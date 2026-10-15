import type { Config } from '@openlisten/core';
import type { Queue } from 'bullmq';

import {
  MS_PER_MINUTE,
  SUGGEST_DISPATCH_JOB,
  SUGGEST_SCHEDULER_ID,
} from '../constants.ts';

export async function scheduleSuggestionChecks(
  queue: Queue,
  config: Config,
): Promise<void> {
  await queue.upsertJobScheduler(
    SUGGEST_SCHEDULER_ID,
    { every: config.BRIEF_TICK_MINUTES * MS_PER_MINUTE },
    { name: SUGGEST_DISPATCH_JOB },
  );
}
