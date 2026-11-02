import {
  MS_PER_SECOND,
  RENEWALS_PER_LEASE,
  WORKSPACE_CONTENDED_LOG,
} from '../constants.ts';
import type { LeaseFactory, LeaseFactoryOptions } from '../types.ts';

export function createLeaseRun({
  redis,
  prefix,
  logger,
  now,
  contended,
}: LeaseFactoryOptions): LeaseFactory {
  return (queue, runtime, queueLimit, job, token) => {
    const leaseMs = runtime.config.POLL_LOCK_SECONDS * MS_PER_SECOND;
    return {
      redis,
      request: {
        key: `${prefix}:inflight:${queue}:${runtime.workspaceId}`,
        limit: Math.min(
          runtime.config.WORKER_WORKSPACE_CONCURRENCY,
          queueLimit,
        ),
        leaseMs,
        renewEveryMs: leaseMs / RENEWALS_PER_LEASE,
      },
      job,
      token,
      now: now(),
      onContended() {
        const scope = `${queue}:${runtime.workspaceId}`;
        if (contended.has(scope)) return;
        contended.add(scope);
        logger.info(
          { queue, workspaceId: runtime.workspaceId },
          WORKSPACE_CONTENDED_LOG,
        );
      },
    };
  };
}
