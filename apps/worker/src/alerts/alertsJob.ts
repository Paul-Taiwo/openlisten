import { schema } from '@openlisten/core';
import { readRouteOutput } from '@openlisten/outputs';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { ALERTS_STOPPED_LOG } from '../constants.ts';
import { releaseAlertsBatch } from '../dispatch/releaseAlertsBatch.ts';
import { settleAlertsBatch } from '../dispatch/settleAlertsBatch.ts';
import { lockRoute } from '../locks/lockRoute.ts';
import type { AlertsDeps, AlertsJob, AlertsJobOutcome } from '../types.ts';
import { deliverRoute } from './deliverRoute.ts';
import { labelledMentions } from '../mentions/labelledMentions.ts';
import { matchesRoute } from './matchesRoute.ts';

const { deliveries, mentions, projects, routes } = schema;

export async function alertsJob(
  deps: AlertsDeps,
  jobId: string,
  job: AlertsJob,
): Promise<AlertsJobOutcome> {
  const { db, config, logger } = deps;
  const { now } = deps;
  const outcome: AlertsJobOutcome = { sent: 0, failed: 0, stopped: false };
  const release = () => releaseAlertsBatch(db, jobId, job.mentionIds);
  const settle = () => settleAlertsBatch(db, jobId, job.mentionIds, now());
  const [live] = await db
    .select({ id: projects.id, workspaceId: projects.workspaceId })
    .from(projects)
    .where(and(eq(projects.id, job.projectId), eq(projects.draft, false)));
  if (live === undefined) {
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

  const [project] = await db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(eq(projects.id, job.projectId));
  if (!project) throw new Error(`Project ${job.projectId} is missing`);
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
    .where(
      and(
        inArray(mentions.id, job.mentionIds),
        eq(mentions.projectId, job.projectId),
        isNull(mentions.duplicateOf),
      ),
    );
  const labelled = labelledMentions(rows);

  let retry: Error | null = null;
  let unavailable = false;
  for (const route of projectRoutes) {
    if (deps.signal.aborted) {
      outcome.stopped = true;
      break;
    }
    const matching = labelled.filter((mention) =>
      matchesRoute(route.match, mention),
    );
    if (matching.length === 0) continue;
    const output = readRouteOutput(route, key, live.workspaceId, logger);
    if (output === null) {
      unavailable = true;
      continue;
    }
    const result = await db.transaction(async (tx) => {
      await lockRoute(tx, route.id);
      const settled = new Set(
        (
          await tx
            .select({ mentionId: deliveries.mentionId })
            .from(deliveries)
            .where(
              and(
                eq(deliveries.routeId, route.id),
                inArray(
                  deliveries.mentionId,
                  matching.map((mention) => mention.id),
                ),
                inArray(deliveries.status, ['sent', 'failed']),
              ),
            )
        ).map((row) => row.mentionId),
      );
      return deliverRoute({
        deps,
        tx,
        route,
        output,
        project,
        workspaceId: live.workspaceId,
        mentions: matching.filter((mention) => !settled.has(mention.id)),
        now,
      });
    });
    outcome.sent += result.sent;
    outcome.failed += result.failed;
    retry ??= result.retry;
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
  if (unavailable) await release();
  else await settle();
  return outcome;
}
