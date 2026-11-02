import { randomUUID } from 'node:crypto';

import { createRedis, loadBootstrapConfig } from '@openlisten/core';
import { Job, Queue, Worker } from 'bullmq';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { acquireWorkspaceLease } from '../src/fairness/acquireWorkspaceLease.ts';
import { runWithLease } from '../src/fairness/runWithLease.ts';
import type { LeaseRequest, WorkspaceLease } from '../src/types.ts';

const redis = createRedis(loadBootstrapConfig().REDIS_URL);
const prefix = `test-run-lease-${randomUUID()}`;
const LONG_MS = 60_000;
const WAIT_MS = 5000;
const POLL_MS = 50;
const open: { queue: Queue; worker: Worker }[] = [];
const held: WorkspaceLease[] = [];

afterEach(async () => {
  await Promise.all(held.splice(0).map((lease) => lease.release()));
  for (const { queue, worker } of open.splice(0)) {
    await worker.close();
    await queue.obliterate({ force: true });
    await queue.close();
  }
  const keys = await redis.keys(`${prefix}:*`);
  if (keys.length > 0) await redis.del(...keys);
});

afterAll(async () => {
  await redis.quit();
});

function request(): LeaseRequest {
  return {
    key: `${prefix}:inflight:classify:${randomUUID()}`,
    limit: 1,
    leaseMs: LONG_MS,
    renewEveryMs: LONG_MS,
  };
}

async function settle(queue: Queue, id: string) {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const job = await Job.fromId(queue, id);
    if (job === undefined) throw new Error('job missing');
    const state = await job.getState();
    if (state === 'delayed' || state === 'completed' || state === 'failed')
      return { state, attemptsMade: job.attemptsMade };
    if (Date.now() > deadline) throw new Error(`stuck in ${state}`);
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
}

async function run(lease: LeaseRequest) {
  const queue = new Queue(`test-run-lease-${randomUUID()}`, {
    connection: redis,
  });
  const calls: string[] = [];
  let contended = 0;
  const worker = new Worker(
    queue.name,
    (job: Job, token) =>
      runWithLease(
        {
          redis,
          request: lease,
          job,
          token,
          now: new Date(),
          onContended: () => {
            contended += 1;
          },
        },
        (signal) => {
          calls.push(signal.aborted ? 'aborted' : 'owned');
          return Promise.resolve('done');
        },
      ),
    { connection: redis },
  );
  open.push({ queue, worker });
  const job = await queue.add('work', {}, { attempts: 2 });
  return {
    outcome: await settle(queue, String(job.id)),
    calls,
    contended: () => contended,
  };
}

describe('runWithLease', () => {
  it('runs the work while owning a slot, then frees it', async () => {
    const lease = request();
    const { outcome, calls } = await run(lease);
    expect(outcome.state).toBe('completed');
    expect(calls).toEqual(['owned']);
    expect(await redis.zcard(lease.key)).toBe(0);
  });

  it('delays a job whose workspace is full without running it or spending an attempt', async () => {
    const lease = request();
    const holder = await acquireWorkspaceLease(redis, lease);
    if (holder === null) throw new Error('no lease');
    held.push(holder);
    const { outcome, calls, contended } = await run(lease);
    expect(outcome).toEqual({ state: 'delayed', attemptsMade: 0 });
    expect(calls).toEqual([]);
    expect(contended()).toBe(1);
  });
});
