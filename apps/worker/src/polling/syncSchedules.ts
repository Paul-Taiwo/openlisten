import { schema, sourceInterval, type Db, type Logger } from '@openlisten/core';
import type { Queue } from 'bullmq';
import { and, eq, isNull } from 'drizzle-orm';

import {
  MS_PER_MINUTE,
  SCHEDULES_KEPT_LOG,
  SOURCE_SCHEDULER_PREFIX,
} from '../constants.ts';
import type { RuntimeRegistry, WorkspaceAdmission } from '../types.ts';

export async function syncSchedules(
  db: Db,
  queue: Queue,
  registry: Pick<RuntimeRegistry, 'forWorkspace'>,
  now: Date,
  logger: Logger,
): Promise<number> {
  const enabled = await db
    .select({
      id: schema.sources.id,
      type: schema.sources.type,
      surgeUntil: schema.sources.surgeUntil,
      pollIntervalMinutes: schema.sources.pollIntervalMinutes,
      workspaceId: schema.projects.workspaceId,
    })
    .from(schema.sources)
    .innerJoin(
      schema.projects,
      eq(schema.projects.id, schema.sources.projectId),
    )
    .where(
      and(
        eq(schema.sources.enabled, true),
        eq(schema.projects.draft, false),
        isNull(schema.projects.deletedAt),
        eq(schema.projects.sample, false),
      ),
    );
  const admissions = new Map<string, WorkspaceAdmission | null>();
  const wanted = new Set<string>();
  for (const source of enabled) {
    const id = `${SOURCE_SCHEDULER_PREFIX}${source.id}`;
    if (!admissions.has(source.workspaceId))
      admissions.set(
        source.workspaceId,
        await registry
          .forWorkspace(source.workspaceId)
          .catch((error: unknown) => {
            logger.error(
              { err: error, workspaceId: source.workspaceId },
              SCHEDULES_KEPT_LOG,
            );
            return null;
          }),
      );
    const admission = admissions.get(source.workspaceId);
    if (admission?.kind === 'skip' && admission.reason === 'paused') continue;
    wanted.add(id);
    if (admission?.kind !== 'run') continue;
    const { config, limits } = admission.runtime;
    const minutes =
      source.surgeUntil !== null && source.surgeUntil > now
        ? config.X_SURGE_POLL_INTERVAL_MINUTES
        : sourceInterval(
            source.type,
            source.pollIntervalMinutes,
            config,
            limits,
          );
    await queue.upsertJobScheduler(
      id,
      { every: minutes * MS_PER_MINUTE },
      {
        name: 'poll',
        data: { sourceId: source.id },
        opts: {
          attempts: config.POLL_JOB_ATTEMPTS,
          backoff: { type: 'exponential', delay: config.POLL_BACKOFF_MS },
        },
      },
    );
  }
  const existing = await queue.getJobSchedulers();
  await Promise.all(
    existing
      .filter(
        (scheduler) =>
          scheduler.key.startsWith(SOURCE_SCHEDULER_PREFIX) &&
          !wanted.has(scheduler.key),
      )
      .map((scheduler) => queue.removeJobScheduler(scheduler.key)),
  );
  return wanted.size;
}
