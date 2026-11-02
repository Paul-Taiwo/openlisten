import { randomUUID } from 'node:crypto';

import { FIXED_QUEUE_CONCURRENCY, SPIKE_CHECK_JOB } from '../constants.ts';
import { releaseAlertsBatch } from '../dispatch/releaseAlertsBatch.ts';
import { runWithLease } from '../fairness/runWithLease.ts';
import { deferBlocked } from '../runtime/deferBlocked.ts';
import { finalAttempt } from '../runtime/finalAttempt.ts';
import { settleAdmission } from '../runtime/settleAdmission.ts';
import { jobIdSchema, mentionBatchJobSchema } from '../schemas.ts';
import type { JobProcessor, ProcessorDeps } from '../types.ts';
import { alertsJob } from './alertsJob.ts';

export function processAlerts(deps: ProcessorDeps): JobProcessor {
  const { db, outputs, registry, now } = deps;
  const logger = deps.logger.child({ module: 'alerts' });
  return async (job, token) => {
    if (job.name === SPIKE_CHECK_JOB) return { status: 'retired' };
    const batchId = jobIdSchema.parse(job.id);
    const batch = mentionBatchJobSchema.parse(job.data);
    const admission = await registry.forProject(batch.projectId);
    if (admission.kind !== 'run')
      return settleAdmission(
        job,
        token,
        admission,
        () =>
          releaseAlertsBatch(db, batch.projectId, batchId, batch.mentionIds),
        now(),
      );
    const { runtime } = admission;
    const run = deps.lease(
      'alerts',
      runtime,
      FIXED_QUEUE_CONCURRENCY,
      job,
      token,
    );
    const outcome = await runWithLease(run, (signal) =>
      alertsJob(
        {
          db,
          outputs,
          config: runtime.config,
          logger,
          now,
          signal,
        },
        batchId,
        batch,
        { token: randomUUID(), final: finalAttempt(job) },
      ),
    );
    if ('status' in outcome && outcome.status === 'blocked')
      return deferBlocked(job, token, now());
    return outcome;
  };
}
