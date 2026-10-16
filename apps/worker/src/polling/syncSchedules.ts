import {
  schema,
  type Config,
  type Db,
  sourceInterval,
  type OperatorLimits,
} from '@openlisten/core';
import type { Queue } from 'bullmq';
import { and, eq } from 'drizzle-orm';

import { MS_PER_MINUTE, SOURCE_SCHEDULER_PREFIX } from '../constants.ts';

export async function syncSchedules(
  db: Db,
  queue: Queue,
  config: Config,
  limits: OperatorLimits,
  now: Date,
): Promise<number> {
  const enabled = await db
    .select({
      id: schema.sources.id,
      type: schema.sources.type,
      surgeUntil: schema.sources.surgeUntil,
      pollIntervalMinutes: schema.sources.pollIntervalMinutes,
    })
    .from(schema.sources)
    .innerJoin(
      schema.projects,
      eq(schema.projects.id, schema.sources.projectId),
    )
    .where(
      and(eq(schema.sources.enabled, true), eq(schema.projects.draft, false)),
    );
  const wanted = new Set<string>();
  for (const source of enabled) {
    const id = `${SOURCE_SCHEDULER_PREFIX}${source.id}`;
    wanted.add(id);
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
