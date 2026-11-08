import { currentRoute, lockRoute, schema } from '@openlisten/core';
import { readRouteOutput } from '@openlisten/outputs';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import {
  ALERTS_STOPPED_LOG,
  BOOKKEEPING_FAILED_LOG,
  DELIVERY_BUDGET_LOG,
  UNCERTAIN_EXECUTION_LOG,
} from '../constants.ts';
import { alertsFamily } from '../dispatch/alertsFamily.ts';
import { claimBatch } from '../execution/claimBatch.ts';
import { claimFence } from '../execution/claimFence.ts';
import { finishBatch } from '../execution/finishBatch.ts';
import { ProviderOutcomeError } from '../execution/providerOutcomeError.ts';
import type {
  AlertsDeps,
  AlertsJob,
  AlertsJobOutcome,
  JobAttempt,
  Transaction,
} from '../types.ts';
import { deliverConnectedLinear } from './deliverConnectedLinear.ts';
import { deliverRoute } from './deliverRoute.ts';
import { leastRecentlyTried } from './leastRecentlyTried.ts';
import { settledMentionIds } from './settledMentionIds.ts';
import { labelledMentions } from '../mentions/labelledMentions.ts';
import { matchesRoute } from './matchesRoute.ts';
import { routeEligible } from './routeEligible.ts';

const { mentions, projects, routes } = schema;

export async function alertsJob(
  deps: AlertsDeps,
  jobId: string,
  job: AlertsJob,
  attempt: JobAttempt,
): Promise<AlertsJobOutcome | { status: 'stale' | 'blocked' }> {
  const { db, config, logger } = deps;
  const { now } = deps;
  const [live] = await db
    .select({ id: projects.id, workspaceId: projects.workspaceId })
    .from(projects)
    .where(eq(projects.id, job.projectId));
  if (live === undefined) return { status: 'stale' };
  const claimed = await claimBatch(db, {
    family: alertsFamily,
    batchId: jobId,
    projectId: job.projectId,
    mentionIds: job.mentionIds,
    workspaceId: live.workspaceId,
    token: attempt.token,
    now: now(),
  });
  if (claimed.status !== 'claimed') return { status: claimed.status };
  const { claim, owned } = claimed;
  const outcome: AlertsJobOutcome = { sent: 0, failed: 0, stopped: false };
  const unfinished = and(
    inArray(mentions.id, owned),
    eq(mentions.alertsBatchId, jobId),
    isNull(mentions.alertsSettledAt),
    isNull(mentions.alertsHeldAt),
  );
  const finish = (
    end: 'finished' | 'uncertain',
    writes: (tx: Transaction) => Promise<void>,
  ) => finishBatch(db, claim, live.workspaceId, end, writes, now());
  const release = () =>
    finish('finished', async (tx) => {
      await tx.update(mentions).set(alertsFamily.release()).where(unfinished);
    });
  const settle = () =>
    finish('finished', async (tx) => {
      await tx
        .update(mentions)
        .set({ alertsSettledAt: now() })
        .where(unfinished);
    });

  let delivering = false;
  try {
    const [project] = await db
      .select({
        id: projects.id,
        name: projects.name,
        draft: projects.draft,
        sample: projects.sample,
        deletedAt: projects.deletedAt,
      })
      .from(projects)
      .where(eq(projects.id, job.projectId));
    if (
      project === undefined ||
      project.draft ||
      project.sample ||
      project.deletedAt !== null
    ) {
      await release();
      return outcome;
    }
    const projectRoutes = await db
      .select()
      .from(routes)
      .where(eq(routes.projectId, job.projectId));
    if (projectRoutes.length === 0) {
      await settle();
      return outcome;
    }
    const key = config.ENCRYPTION_KEY;
    if (key === undefined) {
      logger.warn(
        { projectId: job.projectId, routes: projectRoutes.length },
        'ENCRYPTION_KEY is not set; routes skipped',
      );
      await release();
      return outcome;
    }
    const rows = await db
      .select({
        id: mentions.id,
        url: mentions.url,
        sourceType: mentions.sourceType,
        author: mentions.author,
        text: mentions.text,
        label: mentions.label,
        parentLabel: mentions.parentLabel,
        sentiment: mentions.sentiment,
        relevance: mentions.relevance,
        summary: mentions.summary,
        createdAt: mentions.createdAt,
      })
      .from(mentions)
      .where(and(unfinished, isNull(mentions.duplicateOf)));
    const classifiedAt = new Map(
      (
        await db
          .select({ id: mentions.id, at: mentions.classifiedAt })
          .from(mentions)
          .where(unfinished)
      ).map((row) => [row.id, row.at]),
    );
    const labelled = labelledMentions(rows);

    const ordered = await leastRecentlyTried(db, projectRoutes, owned);

    let retry: ProviderOutcomeError | null = null;
    let unavailable = false;
    let outOfTime = false;
    delivering = true;
    const started = now().getTime();
    for (const route of ordered) {
      if (deps.signal.aborted) {
        outcome.stopped = true;
        break;
      }
      if (now().getTime() - started >= config.OUTPUT_JOB_BUDGET_MS) {
        outOfTime = true;
        break;
      }
      const matching = labelled.filter(
        (mention) =>
          matchesRoute(route.match, mention) &&
          routeEligible(route.createdAt, classifiedAt.get(mention.id) ?? null),
      );
      if (matching.length === 0) continue;
      const output = readRouteOutput(route, key, live.workspaceId, logger);
      if (output === null) {
        unavailable = true;
        continue;
      }
      const ids = matching.map((mention) => mention.id);
      let connected = null;
      if (output.kind === 'linear' && 'connectionId' in output) {
        const settledIds = await settledMentionIds(db, route.id, ids);
        connected = await deliverConnectedLinear({
          deps,
          claim,
          route,
          project,
          workspaceId: live.workspaceId,
          key,
          mentions: matching.filter((mention) => !settledIds.has(mention.id)),
          now,
        });
      }
      const result =
        connected ??
        (await db.transaction(async (tx) => {
          await lockRoute(tx, route.id);
          const [held] = await tx.execute<{ owned: boolean }>(
            sql`select ${claimFence(claim)} as owned`,
          );
          if (held?.owned !== true) return null;
          const fresh = await currentRoute(tx, route);
          if (fresh.status !== 'current') return 'stale' as const;
          const freshOutput = readRouteOutput(
            fresh.route,
            key,
            live.workspaceId,
            logger,
          );
          if (freshOutput === null) return 'stale' as const;
          const settled = await settledMentionIds(tx, route.id, ids);
          return deliverRoute({
            deps,
            tx,
            route: fresh.route,
            output: freshOutput,
            project,
            workspaceId: live.workspaceId,
            mentions: matching.filter((mention) => !settled.has(mention.id)),
            now,
          });
        }));
      if (result === null) {
        outcome.stopped = true;
        break;
      }
      if (result === 'stale') {
        unavailable = true;
        continue;
      }
      if (result.paused) unavailable = true;
      outcome.sent += result.sent;
      outcome.failed += result.failed;
      const { retry: routeRetry } = result;
      if (
        routeRetry !== null &&
        (retry === null || (routeRetry.attributable && !retry.attributable))
      )
        retry = routeRetry;
      if (result.stopped) {
        outcome.stopped = true;
        break;
      }
    }
    if (outcome.stopped) {
      await release();
      logger.warn(
        { jobId, projectId: job.projectId, sent: outcome.sent },
        ALERTS_STOPPED_LOG,
      );
      return outcome;
    }
    if (retry !== null) throw retry;
    if (outOfTime) {
      outcome.stopped = true;
      await release();
      logger.warn(
        { jobId, projectId: job.projectId, sent: outcome.sent },
        DELIVERY_BUDGET_LOG,
      );
      return outcome;
    }
    if (unavailable) await release();
    else await settle();
    return outcome;
  } catch (error) {
    const recorded = (end: Promise<boolean>) =>
      end.catch((bookkeeping: unknown) => {
        logger.error({ err: bookkeeping, jobId }, BOOKKEEPING_FAILED_LOG);
        return false;
      });
    if (error instanceof ProviderOutcomeError) {
      await recorded(
        finish('finished', async (tx) => {
          if (!attempt.final || !error.attributable) return;
          await tx
            .update(mentions)
            .set(alertsFamily.failed(jobId))
            .where(
              and(
                unfinished,
                sql`${mentions.alertsFailedBatch} is distinct from ${jobId}`,
              ),
            );
        }),
      );
    } else if (delivering) {
      await recorded(
        finish('uncertain', async (tx) => {
          await tx
            .update(mentions)
            .set(alertsFamily.hold('uncertain', now()))
            .where(unfinished);
        }),
      );
      logger.error({ err: error, jobId }, UNCERTAIN_EXECUTION_LOG);
    } else {
      await recorded(finish('finished', () => Promise.resolve()));
    }
    throw error;
  }
}
