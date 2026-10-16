import { DelayedError, type Job } from 'bullmq';

import type { WorkspaceAdmission } from '../types.ts';
import { deferJob } from './deferJob.ts';

export async function settleAdmission(
  job: Job,
  token: string | undefined,
  admission: Exclude<WorkspaceAdmission, { kind: 'run' }>,
  release: () => Promise<void>,
  now: Date,
): Promise<{ status: 'skipped' | 'expired' }> {
  if (admission.kind === 'defer') {
    const deferred = await deferJob(job, token, now);
    if (deferred === 'deferred') throw new DelayedError();
  }
  await release();
  return { status: admission.kind === 'skip' ? 'skipped' : 'expired' };
}
