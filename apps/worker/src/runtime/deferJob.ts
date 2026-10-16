import type { Job } from 'bullmq';

import { DEFER_DELAY_MS, MAX_DEFERRALS } from '../constants.ts';
import { deferralSchema, jobDataSchema } from '../schemas.ts';

export async function deferJob(
  job: Job,
  token: string | undefined,
  now: Date,
): Promise<'deferred' | 'expired'> {
  const data = jobDataSchema.parse(job.data);
  const { deferrals } = deferralSchema.parse(data);
  if (deferrals >= MAX_DEFERRALS) return 'expired';
  await job.updateData({ ...data, deferrals: deferrals + 1 });
  await job.moveToDelayed(now.getTime() + DEFER_DELAY_MS, token);
  return 'deferred';
}
