import { randomUUID } from 'node:crypto';

import type { Redis } from 'ioredis';

import {
  ACQUIRE_LEASE_SCRIPT,
  RELEASE_LEASE_SCRIPT,
  RENEW_LEASE_SCRIPT,
} from '../constants.ts';
import type { LeaseRequest, WorkspaceLease } from '../types.ts';

export async function acquireWorkspaceLease(
  redis: Redis,
  request: LeaseRequest,
): Promise<WorkspaceLease | null> {
  const { key, limit, leaseMs, renewEveryMs } = request;
  const token = randomUUID();
  const acquired = await redis.eval(
    ACQUIRE_LEASE_SCRIPT,
    1,
    key,
    token,
    limit,
    leaseMs,
  );
  if (acquired !== 1) return null;
  const ownership = new AbortController();
  const renewal = setInterval(() => {
    void redis.eval(RENEW_LEASE_SCRIPT, 1, key, token, leaseMs).then(
      (renewed) => {
        if (renewed !== 1) ownership.abort();
      },
      (error: unknown) => {
        ownership.abort(error);
      },
    );
  }, renewEveryMs);
  return {
    signal: ownership.signal,
    async release() {
      clearInterval(renewal);
      await redis.eval(RELEASE_LEASE_SCRIPT, 1, key, token);
    },
  };
}
