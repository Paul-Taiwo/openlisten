import type { Config } from '@openlisten/core';
import type { Queue } from 'bullmq';

import {
  BRIEFS_JOB,
  BRIEFS_SCHEDULER_ID,
  MS_PER_MINUTE,
} from '../constants.ts';

export async function scheduleBriefChecks(
  queue: Queue,
  config: Config,
): Promise<void> {
  await queue.upsertJobScheduler(
    BRIEFS_SCHEDULER_ID,
    { every: config.BRIEF_TICK_MINUTES * MS_PER_MINUTE },
    {
      name: BRIEFS_JOB,
      opts: {
        attempts: config.POLL_JOB_ATTEMPTS,
        backoff: { type: 'exponential', delay: config.POLL_BACKOFF_MS },
      },
    },
  );
}
