import { schema, type Config, type Db } from '@openlisten/core';
import type { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';

import { MS_PER_MINUTE, SOURCE_SCHEDULER_PREFIX } from '../constants.ts';

export async function syncSchedules(
  db: Db,
  queue: Queue,
  config: Config,
  now: Date = new Date(),
): Promise<number> {
  const enabled = await db
    .select()
    .from(schema.sources)
    .where(eq(schema.sources.enabled, true));
  const wanted = new Set<string>();
  for (const source of enabled) {
    const id = `${SOURCE_SCHEDULER_PREFIX}${source.id}`;
    wanted.add(id);
    const minutes =
      source.surgeUntil !== null && source.surgeUntil > now
        ? config.X_SURGE_POLL_INTERVAL_MINUTES
        : source.pollIntervalMinutes;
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
