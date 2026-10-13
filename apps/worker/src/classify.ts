import {
  BudgetExceededError,
  createBudgetGuard,
  schema,
  type BudgetReservation,
  type Config,
  type Db,
  type Logger,
} from '@openlisten/core';
import {
  ClassifyBatchError,
  classifyBatch,
  estimateInputBytes,
  type Classification,
  type ClassifierPack,
  type LlmSetup,
  type LlmUsage,
} from '@openlisten/llm';
import type { Queue } from 'bullmq';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import type { Redis } from 'ioredis';

import { dispatchAlerts, type ClassifyJob } from './dispatch.ts';
import { lockContentHashes } from './locks.ts';

const { mentions, projects } = schema;
const CLASSIFY_ATTEMPTS = 2;
const TOKENS_PER_MTOK = 1_000_000;
const PROVIDER_OVERHEAD_TOKENS = 2000;
const BUDGET_QUERY_KEY = 'classify';

export interface ClassifyDeps {
  db: Db;
  redis: Redis;
  alertsQueue: Queue;
  llm: LlmSetup;
  packs: ClassifierPack[];
  config: Config;
  logger: Logger;
  now?: () => Date;
}

export interface ClassifyOutcome {
  classified: number;
  unclassified: number;
  alerted: number;
}

function costUsd(llm: LlmSetup, usage: LlmUsage): number {
  return (
    (usage.inputTokens * llm.priceInputPerMtok +
      usage.outputTokens * llm.priceOutputPerMtok) /
    TOKENS_PER_MTOK
  );
}

export async function classifyJob(
  deps: ClassifyDeps,
  jobId: string,
  job: ClassifyJob,
): Promise<ClassifyOutcome> {
  const { db, llm, config } = deps;
  const now = deps.now ?? (() => new Date());
  const rows = await db
    .select({
      id: mentions.id,
      text: mentions.text,
      sourceType: mentions.sourceType,
      contentHash: mentions.contentHash,
      classifiedAt: mentions.classifiedAt,
    })
    .from(mentions)
    .where(
      and(
        inArray(mentions.id, job.mentionIds),
        eq(mentions.projectId, job.projectId),
      ),
    );
  const pending = rows.filter((row) => row.classifiedAt === null);
  let classified = 0;
  let unclassified = 0;

  if (pending.length > 0) {
    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, job.projectId));
    if (!project) throw new Error(`Project ${job.projectId} is missing`);
    const hashOf = new Map(pending.map((row) => [row.id, row.contentHash]));
    const budget = createBudgetGuard({
      db,
      redis: deps.redis,
      projectId: project.id,
      provider: 'llm',
      capUsd: config.LLM_MONTHLY_BUDGET_USD,
      warningPercent: config.BUDGET_WARNING_PERCENT,
      now,
    });

    const save = async (labels: Map<string, Classification>) => {
      if (labels.size === 0) return;
      await db.transaction(async (tx) => {
        await lockContentHashes(
          tx,
          project.id,
          [...labels.keys()].flatMap((id) => hashOf.get(id) ?? []),
        );
        for (const [id, classification] of labels) {
          await tx
            .update(mentions)
            .set({ ...classification, classifiedAt: now() })
            .where(
              and(
                or(eq(mentions.id, id), eq(mentions.duplicateOf, id)),
                isNull(mentions.classifiedAt),
              ),
            );
        }
      });
      classified += labels.size;
    };

    const classifyGroup = async (group: typeof pending) => {
      const input = { project, packs: deps.packs, mentions: group };
      const attemptWorstCase =
        llm.provider.billedCallsPerRequest *
        costUsd(llm, {
          inputTokens: estimateInputBytes(input) + PROVIDER_OVERHEAD_TOKENS,
          outputTokens: config.LLM_MAX_OUTPUT_TOKENS,
        });
      let reservation: BudgetReservation;
      try {
        reservation = await budget.reserve(
          CLASSIFY_ATTEMPTS * attemptWorstCase,
        );
      } catch (error) {
        if (!(error instanceof BudgetExceededError)) throw error;
        deps.logger.warn(
          { jobId, projectId: project.id },
          'LLM budget exhausted; mentions left unclassified',
        );
        return { exhausted: true, failed: [] };
      }
      try {
        const result = await classifyBatch(llm.provider, input);
        await reservation.settle(
          result.usage === null
            ? CLASSIFY_ATTEMPTS * attemptWorstCase
            : costUsd(llm, result.usage),
          BUDGET_QUERY_KEY,
        );
        if (result.refused) {
          deps.logger.warn(
            { jobId, mentions: group.length },
            'LLM declined to classify',
          );
        }
        await save(result.classifications);
        return { exhausted: false, failed: result.unclassified };
      } catch (error) {
        if (!(error instanceof ClassifyBatchError)) throw error;
        const spent =
          (error.usage === null
            ? error.completedAttempts * attemptWorstCase
            : costUsd(llm, error.usage)) +
          (error.definitive ? 0 : attemptWorstCase);
        if (spent === 0) await reservation.release();
        else await reservation.settle(spent, BUDGET_QUERY_KEY);
        throw error;
      }
    };

    const batch = await classifyGroup(pending);
    if (!batch.exhausted && pending.length > 1) {
      for (const row of pending.filter((item) =>
        batch.failed.includes(item.id),
      )) {
        if ((await classifyGroup([row])).exhausted) break;
      }
    }

    await db.transaction(async (tx) => {
      await lockContentHashes(tx, project.id, [...hashOf.values()]);
      const leftover = await tx
        .update(mentions)
        .set({ classifiedAt: now() })
        .where(
          and(
            inArray(
              mentions.id,
              pending.map((row) => row.id),
            ),
            isNull(mentions.classifiedAt),
          ),
        )
        .returning({ id: mentions.id });
      if (leftover.length > 0) {
        await tx
          .update(mentions)
          .set({ classifiedAt: now() })
          .where(
            and(
              inArray(
                mentions.duplicateOf,
                leftover.map((row) => row.id),
              ),
              isNull(mentions.classifiedAt),
            ),
          );
      }
      unclassified = leftover.length;
    });
  }

  const alerted = await dispatchAlerts(db, deps.alertsQueue, config, now);
  return { classified, unclassified, alerted };
}
