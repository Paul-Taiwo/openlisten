import { randomUUID } from 'node:crypto';

import { createRedis, loadBootstrapConfig } from '@openlisten/core';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { acquireWorkspaceLease } from '../src/fairness/acquireWorkspaceLease.ts';
import type { LeaseRequest, WorkspaceLease } from '../src/types.ts';

const redis = createRedis(loadBootstrapConfig().REDIS_URL);
const prefix = `test-lease-${randomUUID()}`;
const LONG_MS = 60_000;
const SHORT_MS = 150;
const held: WorkspaceLease[] = [];

function request(change: Partial<LeaseRequest> = {}): LeaseRequest {
  return {
    key: `${prefix}:inflight:classify:${randomUUID()}`,
    limit: 2,
    leaseMs: LONG_MS,
    renewEveryMs: LONG_MS,
    ...change,
  };
}

async function acquire(lease: LeaseRequest) {
  const acquired = await acquireWorkspaceLease(redis, lease);
  if (acquired !== null) held.push(acquired);
  return acquired;
}

function wait(ms: number) {
  return new Promise((done) => setTimeout(done, ms));
}

afterEach(async () => {
  await Promise.all(held.splice(0).map((lease) => lease.release()));
  const keys = await redis.keys(`${prefix}:*`);
  if (keys.length > 0) await redis.del(...keys);
});

afterAll(async () => {
  await redis.quit();
});

describe('acquireWorkspaceLease', () => {
  it("keeps another workspace's slots when one workspace releases or lets its lease expire", async () => {
    const alpha = request({
      limit: 1,
      leaseMs: SHORT_MS,
      renewEveryMs: LONG_MS,
    });
    const bravo = request({ limit: 1 });
    const expiring = await acquire(alpha);
    expect(expiring).not.toBeNull();
    expect(await acquire(bravo)).not.toBeNull();
    await wait(SHORT_MS * 2);
    expect(await acquire(alpha)).not.toBeNull();
    expect(await acquire(bravo)).toBeNull();
    await expiring?.release();
    expect(await acquire(bravo)).toBeNull();
  });

  it('admits up to the limit, refuses the next, and frees a slot on release', async () => {
    const lease = request();
    const first = await acquire(lease);
    expect(first).not.toBeNull();
    expect(await acquire(lease)).not.toBeNull();
    expect(await acquire(lease)).toBeNull();
    await first?.release();
    expect(await acquire(lease)).not.toBeNull();
  });

  it('never admits more than the limit under parallel acquires', async () => {
    const lease = request({ limit: 3 });
    const results = await Promise.all(
      Array.from({ length: 20 }, () => acquire(lease)),
    );
    expect(results.filter((result) => result !== null)).toHaveLength(3);
  });

  it('frees an expired slot, and the old owner can neither renew nor release its successor', async () => {
    const lease = request({
      limit: 1,
      leaseMs: SHORT_MS,
      renewEveryMs: LONG_MS,
    });
    const old = await acquire(lease);
    expect(old).not.toBeNull();
    await wait(SHORT_MS * 2);
    const successor = await acquire({ ...lease, leaseMs: LONG_MS });
    expect(successor).not.toBeNull();
    await old?.release();
    expect(await acquire(lease)).toBeNull();
    expect(await redis.zcard(lease.key)).toBe(1);
  });

  it('signals loss when a renewal finds its slot expired, without taking it back', async () => {
    const lease = request({
      limit: 1,
      leaseMs: SHORT_MS,
      renewEveryMs: SHORT_MS * 2,
    });
    const old = await acquire(lease);
    await wait(SHORT_MS * 3);
    expect(old?.signal.aborted).toBe(true);
    expect(await redis.zcard(lease.key)).toBe(0);
  });

  it('keeps a renewed slot past its first expiry', async () => {
    const lease = request({
      limit: 1,
      leaseMs: SHORT_MS * 2,
      renewEveryMs: SHORT_MS / 2,
    });
    const owner = await acquire(lease);
    await wait(SHORT_MS * 4);
    expect(owner?.signal.aborted).toBe(false);
    expect(await acquire(lease)).toBeNull();
  });

  it('expires the whole key with its last live slot', async () => {
    const lease = request({ limit: 1 });
    await acquire(lease);
    const ttl = await redis.pttl(lease.key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(LONG_MS);
  });
});
