import { schema } from '@openlisten/core';
import { readRouteOutput } from '@openlisten/outputs';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { lockRoute } from '../locks/lockRoute.ts';
import type { AlertsDeps, AlertsJob, AlertsOutcome } from '../types.ts';
import { deliverRoute } from './deliverRoute.ts';
import { labelledMentions } from '../mentions/labelledMentions.ts';
import { matchesRoute } from './matchesRoute.ts';

const { deliveries, mentions, projects, routes } = schema;

export async function alertsJob(
  deps: AlertsDeps,
  job: AlertsJob,
): Promise<AlertsOutcome> {
  const { db, config, logger } = deps;
  const { now } = deps;
  const outcome: AlertsOutcome = { sent: 0, failed: 0 };
  const [live] = await db
    .select({ id: projects.id, workspaceId: projects.workspaceId })
    .from(projects)
    .where(and(eq(projects.id, job.projectId), eq(projects.draft, false)));
  if (live === undefined) return outcome;
  const projectRoutes = await db
    .select()
    .from(routes)
    .where(eq(routes.projectId, job.projectId));
  if (projectRoutes.length === 0) return outcome;
  const key = config.ENCRYPTION_KEY;
  if (key === undefined) {
    logger.warn(
      { projectId: job.projectId, routes: projectRoutes.length },
      'ENCRYPTION_KEY is not set; routes skipped',
    );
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
  for (const route of projectRoutes) {
    const matching = labelled.filter((mention) =>
      matchesRoute(route.match, mention),
    );
    if (matching.length === 0) continue;
    const output = readRouteOutput(route, key, live.workspaceId, logger);
    if (output === null) continue;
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
  }
  if (retry !== null) throw retry;
  return outcome;
}
