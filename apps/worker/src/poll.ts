import { randomUUID } from 'node:crypto';

import {
  BudgetExceededError,
  contentHash,
  createBudgetGuard,
  rawMentionSchema,
  schema,
  type Config,
  type Db,
  type Logger,
  type RawMention,
} from '@openlisten/core';
import { keywordMatcher } from '@openlisten/sources';
import { UnrecoverableError, type Queue } from 'bullmq';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';

import { dispatchAlerts, dispatchClassify } from './dispatch.ts';
import { lockContentHashes } from './locks.ts';
import type { Poller } from './sources.ts';

const { mentions, projects, runs, sources } = schema;

const RELEASE_LOCK_SCRIPT =
  "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";
const RENEW_LOCK_SCRIPT =
  "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('EXPIRE', KEYS[1], ARGV[2]) end return 0";
const RENEWALS_PER_LEASE = 3;
const MS_PER_SECOND = 1000;

export interface PollDeps {
  db: Db;
  redis: Redis;
  classifyQueue: Queue;
  alertsQueue: Queue;
  pollers: Record<string, Poller>;
  config: Config;
  logger: Logger;
  now?: () => Date;
}

export type PollOutcome =
  | { status: 'skipped' | 'locked' | 'disabled' }
  | { status: 'polled'; fetched: number; inserted: number; queued: number };

export class LeaseLostError extends Error {
  constructor(sourceId: string) {
    super(`Poll of source ${sourceId} lost its lease; results discarded`);
    this.name = 'LeaseLostError';
  }
}

export function prefilter(
  candidates: RawMention[],
  keywords: string[],
  negativeKeywords: string[],
): RawMention[] {
  const wanted = keywordMatcher(keywords);
  const unwanted = keywordMatcher(negativeKeywords);
  return candidates.filter(
    (mention) => wanted(mention.text) && !unwanted(mention.text),
  );
}

export async function pollSource(
  deps: PollDeps,
  sourceId: string,
): Promise<PollOutcome> {
  const { db, redis, config } = deps;
  const now = deps.now ?? (() => new Date());
  const lockKey = `poll-lock:${sourceId}`;
  const owner = randomUUID();
  const locked = await redis.set(
    lockKey,
    owner,
    'EX',
    config.POLL_LOCK_SECONDS,
    'NX',
  );
  if (locked !== 'OK') return { status: 'locked' };

  const lease = { lost: false };
  const renewal = setInterval(
    () => {
      void redis
        .eval(RENEW_LOCK_SCRIPT, 1, lockKey, owner, config.POLL_LOCK_SECONDS)
        .then(
          (renewed) => {
            if (renewed !== 1) lease.lost = true;
          },
          () => {
            lease.lost = true;
          },
        );
    },
    (config.POLL_LOCK_SECONDS * MS_PER_SECOND) / RENEWALS_PER_LEASE,
  );
  let runId: string | null = null;

  try {
    const [source] = await db
      .update(sources)
      .set({ pollGeneration: sql`${sources.pollGeneration} + 1` })
      .where(eq(sources.id, sourceId))
      .returning();
    if (!source?.enabled) return { status: 'skipped' };
    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, source.projectId));
    if (!project) throw new Error(`Project of source ${source.id} is missing`);
    const ownsLease = async () =>
      !lease.lost && (await redis.get(lockKey)) === owner;

    const [run] = await db
      .insert(runs)
      .values({ sourceId: source.id, startedAt: now() })
      .returning({ id: runs.id });
    if (!run) throw new Error('Run insert returned no row');
    runId = run.id;

    const poller = deps.pollers[source.type];
    if (poller === undefined) {
      throw new UnrecoverableError(`Unknown source type: ${source.type}`);
    }
    const pending = poller({
      source,
      project,
      surgeActive: source.surgeUntil !== null && source.surgeUntil > now(),
      budget: createBudgetGuard({
        db,
        redis,
        projectId: project.id,
        provider: 'x',
        capUsd: config.X_MONTHLY_CAP_USD,
        warningPercent: config.BUDGET_WARNING_PERCENT,
        now,
      }),
    });
    if (pending === null) {
      await db
        .update(runs)
        .set({
          finishedAt: now(),
          error: 'Source disabled: credentials missing',
        })
        .where(eq(runs.id, run.id));
      return { status: 'disabled' };
    }
    const result = await pending;

    const valid = result.mentions.flatMap((mention) => {
      const parsed = rawMentionSchema.safeParse(mention);
      return parsed.success ? [parsed.data] : [];
    });
    if (valid.length < result.mentions.length) {
      deps.logger.warn(
        { sourceId: source.id, dropped: result.mentions.length - valid.length },
        'Dropped mentions that failed validation',
      );
    }
    const kept = prefilter(valid, project.keywords, project.negativeKeywords)
      .map((mention) => ({ mention, hash: contentHash(mention.text) }))
      .sort(
        (a, b) => a.mention.createdAt.getTime() - b.mention.createdAt.getTime(),
      );

    if (!(await ownsLease())) throw new LeaseLostError(source.id);
    const inserted = await db.transaction(async (tx) => {
      const fenced = await tx
        .update(sources)
        .set({ cursor: result.nextCursor })
        .where(
          and(
            eq(sources.id, source.id),
            eq(sources.pollGeneration, source.pollGeneration),
          ),
        )
        .returning({ id: sources.id });
      if (fenced.length === 0) throw new LeaseLostError(source.id);

      await lockContentHashes(
        tx,
        project.id,
        kept.map((item) => item.hash),
      );

      let count = 0;
      for (const { mention, hash } of kept) {
        const [original] = await tx
          .select({
            id: mentions.id,
            relevance: mentions.relevance,
            label: mentions.label,
            parentLabel: mentions.parentLabel,
            sentiment: mentions.sentiment,
            summary: mentions.summary,
            classifiedAt: mentions.classifiedAt,
          })
          .from(mentions)
          .where(
            and(
              eq(mentions.projectId, project.id),
              eq(mentions.contentHash, hash),
              isNull(mentions.duplicateOf),
            ),
          )
          .orderBy(asc(mentions.createdAt))
          .limit(1);
        const [saved] = await tx
          .insert(mentions)
          .values({
            ...mention,
            projectId: project.id,
            sourceId: source.id,
            contentHash: hash,
            ...(original === undefined
              ? { duplicateOf: null }
              : {
                  duplicateOf: original.id,
                  relevance: original.relevance,
                  label: original.label,
                  parentLabel: original.parentLabel,
                  sentiment: original.sentiment,
                  summary: original.summary,
                  classifiedAt: original.classifiedAt,
                }),
          })
          .onConflictDoNothing({
            target: [
              mentions.projectId,
              mentions.sourceType,
              mentions.externalId,
            ],
          })
          .returning({ id: mentions.id });
        if (saved !== undefined) count += 1;
      }
      await tx
        .update(runs)
        .set({
          finishedAt: now(),
          fetched: result.mentions.length,
          inserted: count,
          costUsd: result.costUsd,
        })
        .where(eq(runs.id, run.id));
      if (!(await ownsLease())) throw new LeaseLostError(source.id);
      return count;
    });

    const queued = await dispatchClassify(db, deps.classifyQueue, config, now);
    await dispatchAlerts(db, deps.alertsQueue, config, now);
    return {
      status: 'polled',
      fetched: result.mentions.length,
      inserted,
      queued,
    };
  } catch (error) {
    if (runId !== null) {
      await db
        .update(runs)
        .set({ finishedAt: now(), error: String(error) })
        .where(and(eq(runs.id, runId), isNull(runs.error)));
    }
    if (error instanceof BudgetExceededError) {
      const unrecoverable = new UnrecoverableError(error.message);
      unrecoverable.cause = error;
      throw unrecoverable;
    }
    throw error;
  } finally {
    clearInterval(renewal);
    await redis.eval(RELEASE_LOCK_SCRIPT, 1, lockKey, owner);
  }
}
