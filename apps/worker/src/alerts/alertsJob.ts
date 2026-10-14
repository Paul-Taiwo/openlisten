import { decryptSecret, schema } from '@openlisten/core';
import { outputConfigSchema, type OutputConfig } from '@openlisten/outputs';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { lockRoute } from '../locks/lockRoute.ts';
import type { AlertsDeps, AlertsJob, AlertsOutcome } from '../types.ts';
import { deliverRoute } from './deliverRoute.ts';
import { matchesRoute } from './matchesRoute.ts';

const { deliveries, mentions, projects, routes } = schema;

export async function alertsJob(
  deps: AlertsDeps,
  job: AlertsJob,
): Promise<AlertsOutcome> {
  const { db, config, logger } = deps;
  const now = deps.now ?? (() => new Date());
  const outcome: AlertsOutcome = { sent: 0, failed: 0 };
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
  const labelled = rows.flatMap(
    ({ label, parentLabel, sentiment, relevance, ...row }) =>
      label === null ||
      parentLabel === null ||
      sentiment === null ||
      relevance === null
        ? []
        : [{ ...row, label, parentLabel, sentiment, relevance }],
  );

  let retry: Error | null = null;
  for (const route of projectRoutes) {
    const matching = labelled.filter((mention) =>
      matchesRoute(route.match, mention),
    );
    if (matching.length === 0) continue;
    let output: OutputConfig;
    try {
      output = outputConfigSchema.parse(
        JSON.parse(decryptSecret(route.outputConfig, key)),
      );
    } catch {
      logger.error(
        { routeId: route.id },
        'Route output config cannot be decrypted or read; route skipped',
      );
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
