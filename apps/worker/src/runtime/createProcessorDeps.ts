import { FIXED_QUEUE_CONCURRENCY } from '../constants.ts';
import { createLeaseRun } from '../fairness/createLeaseRun.ts';
import type { ProcessorDeps, ProcessorDepsOptions } from '../types.ts';

export function createProcessorDeps({
  appUrl,
  db,
  redis,
  queues,
  registry,
  outputs,
  logger,
  now,
  prefix,
  contended,
}: ProcessorDepsOptions): ProcessorDeps {
  const lease = createLeaseRun({ redis, prefix, logger, now, contended });
  return {
    appUrl,
    db,
    redis,
    queues,
    registry,
    outputs,
    logger,
    now,
    lease,
    projectJobs: {
      db,
      redis,
      prefix,
      registry,
      now,
      logger,
      lease: (queue, runtime, job, token) =>
        lease(queue, runtime, FIXED_QUEUE_CONCURRENCY, job, token),
    },
    projectControl: async () => ({
      db,
      redis,
      prefix,
      runtimes: await registry.ready(),
      now: now(),
    }),
  };
}
