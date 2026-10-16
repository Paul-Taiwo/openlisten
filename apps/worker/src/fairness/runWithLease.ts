import { randomInt } from 'node:crypto';

import { DelayedError } from 'bullmq';

import { CONTENTION_DELAY_MS, CONTENTION_JITTER_MS } from '../constants.ts';
import type { LeaseRun } from '../types.ts';
import { acquireWorkspaceLease } from './acquireWorkspaceLease.ts';

export async function runWithLease<T>(
  run: LeaseRun,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const lease = await acquireWorkspaceLease(run.redis, run.request);
  if (lease === null) {
    run.onContended();
    await run.job.moveToDelayed(
      run.now.getTime() + CONTENTION_DELAY_MS + randomInt(CONTENTION_JITTER_MS),
      run.token,
    );
    throw new DelayedError();
  }
  try {
    return await work(lease.signal);
  } finally {
    await lease.release();
  }
}
