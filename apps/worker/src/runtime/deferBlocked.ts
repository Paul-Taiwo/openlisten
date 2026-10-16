import { DelayedError, type Job } from 'bullmq';

import { deferJob } from './deferJob.ts';

export async function deferBlocked(
  job: Job,
  token: string | undefined,
  now: Date,
): Promise<{ status: 'blocked' }> {
  if ((await deferJob(job, token, now)) === 'deferred')
    throw new DelayedError();
  return { status: 'blocked' };
}
