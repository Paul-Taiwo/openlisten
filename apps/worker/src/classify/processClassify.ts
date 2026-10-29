import { randomUUID } from 'node:crypto';

import { releaseClassifyBatch } from '../dispatch/releaseClassifyBatch.ts';
import { runWithLease } from '../fairness/runWithLease.ts';
import { deferBlocked } from '../runtime/deferBlocked.ts';
import { finalAttempt } from '../runtime/finalAttempt.ts';
import { jobJev } from '../runtime/jobJev.ts';
import { jobLlm } from '../runtime/jobLlm.ts';
import { settleAdmission } from '../runtime/settleAdmission.ts';
import { jobIdSchema, mentionBatchJobSchema } from '../schemas.ts';
import type { JobProcessor, ProcessorDeps } from '../types.ts';
import { classifyJob } from './classifyJob.ts';

export function processClassify(deps: ProcessorDeps): JobProcessor {
  const { db, redis, queues, registry, now } = deps;
  const logger = deps.logger.child({ module: 'classify' });
  return async (job, token) => {
    const batchId = jobIdSchema.parse(job.id);
    const batch = mentionBatchJobSchema.parse(job.data);
    const release = () =>
      releaseClassifyBatch(db, batch.projectId, batchId, batch.mentionIds);
    const admission = await registry.forProject(batch.projectId);
    if (admission.kind !== 'run')
      return settleAdmission(job, token, admission, release, now());
    const { runtime } = admission;
    if (runtime.llm === null && runtime.jev === null)
      return settleAdmission(
        job,
        token,
        {
          kind: 'defer',
          workspaceId: runtime.workspaceId,
          reason: 'no-classifier',
        },
        release,
        now(),
      );
    const run = deps.lease(
      'classify',
      runtime,
      runtime.config.CLASSIFY_CONCURRENCY,
      job,
      token,
    );
    const outcome = await runWithLease(run, (signal) =>
      classifyJob(
        {
          workspaceId: runtime.workspaceId,
          db,
          redis,
          alertsQueue: queues.alerts,
          llm: jobLlm(runtime, signal),
          jev: jobJev(runtime, signal),
          packs: runtime.packs,
          config: runtime.config,
          limits: runtime.limits,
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
