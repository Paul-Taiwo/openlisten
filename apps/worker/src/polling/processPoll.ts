import { runWithLease } from '../fairness/runWithLease.ts';
import { pollJobSchema } from '../schemas.ts';
import type { JobProcessor, ProcessorDeps } from '../types.ts';
import { pollSource } from './pollSource.ts';

export function processPoll(
  deps: ProcessorDeps,
  sync: () => Promise<unknown>,
): JobProcessor {
  const { db, redis, queues, registry, now } = deps;
  const logger = deps.logger.child({ module: 'poll' });
  return async (job, token) => {
    if (job.name === 'sync') return sync();
    const { sourceId } = pollJobSchema.parse(job.data);
    const admission = await registry.forSource(sourceId);
    if (admission.kind !== 'run')
      return { status: admission.kind === 'skip' ? 'skipped' : 'paused' };
    const { runtime } = admission;
    const run = deps.lease(
      'poll-source',
      runtime,
      runtime.config.WORKER_POLL_CONCURRENCY,
      job,
      token,
    );
    return runWithLease(run, (signal) =>
      pollSource(
        {
          db,
          redis,
          classifyQueue: queues.classify,
          alertsQueue: queues.alerts,
          pollers: runtime.pollers,
          classifierReady: runtime.llm !== null || runtime.jev !== null,
          config: runtime.config,
          limits: runtime.limits,
          logger,
          now,
          signal,
        },
        sourceId,
      ),
    );
  };
}
