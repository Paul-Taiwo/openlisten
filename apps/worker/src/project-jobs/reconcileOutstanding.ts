import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

import {
  ENQUEUE_GRACE_MS,
  LIVE_JOB_STATES,
  OCCURRENCE_SEPARATOR,
  RELEASE_OCCURRENCE_SCRIPT,
  RELEASE_STALE_OCCURRENCE_SCRIPT,
} from '../constants.ts';

export async function reconcileOutstanding(
  redis: Redis,
  key: string,
  queue: Queue,
): Promise<number> {
  let released = 0;
  for (const [identity, value] of Object.entries(await redis.hgetall(key))) {
    const [occurrenceId] = value.split(OCCURRENCE_SEPARATOR);
    const state =
      occurrenceId === undefined
        ? 'unknown'
        : await queue.getJobState(occurrenceId);
    if (LIVE_JOB_STATES.includes(state)) continue;
    released += Number(
      state === 'unknown'
        ? await redis.eval(
            RELEASE_STALE_OCCURRENCE_SCRIPT,
            1,
            key,
            identity,
            value,
            ENQUEUE_GRACE_MS,
          )
        : await redis.eval(RELEASE_OCCURRENCE_SCRIPT, 1, key, identity, value),
    );
  }
  return released;
}
