import type { Config, QueueName } from '@openlisten/core';
import type { Queue } from 'bullmq';

import {
  BRIEFS_JOB,
  BRIEFS_SCHEDULER_ID,
  MS_PER_MINUTE,
  MS_PER_SECOND,
  SPIKE_CHECK_JOB,
  SPIKE_CHECK_SCHEDULER_ID,
  SUGGEST_DISPATCH_JOB,
  SUGGEST_SCHEDULER_ID,
  SYNC_SCHEDULER_ID,
} from '../constants.ts';
import type { SchedulerSpec } from '../types.ts';

export function schedulerSpecs(
  config: Config,
  queues: Record<QueueName, Queue>,
): SchedulerSpec[] {
  const retried = {
    attempts: config.POLL_JOB_ATTEMPTS,
    backoffMs: config.POLL_BACKOFF_MS,
  };
  const once = { attempts: null, backoffMs: null };
  return [
    {
      queue: queues['poll-source'],
      id: SYNC_SCHEDULER_ID,
      name: 'sync',
      every: config.SCHEDULE_SYNC_SECONDS * MS_PER_SECOND,
      ...once,
    },
    {
      queue: queues.spikes,
      id: SPIKE_CHECK_SCHEDULER_ID,
      name: SPIKE_CHECK_JOB,
      every: config.SPIKE_CHECK_MINUTES * MS_PER_MINUTE,
      ...retried,
    },
    {
      queue: queues.briefs,
      id: BRIEFS_SCHEDULER_ID,
      name: BRIEFS_JOB,
      every: config.BRIEF_TICK_MINUTES * MS_PER_MINUTE,
      ...retried,
    },
    {
      queue: queues.suggestions,
      id: SUGGEST_SCHEDULER_ID,
      name: SUGGEST_DISPATCH_JOB,
      every: config.BRIEF_TICK_MINUTES * MS_PER_MINUTE,
      ...once,
    },
  ];
}
