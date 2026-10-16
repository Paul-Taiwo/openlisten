import { randomUUID } from 'node:crypto';

import { createRedis, loadBootstrapConfig } from '@openlisten/core';
import { Job, Queue, Worker } from 'bullmq';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { runWithLease } from '../src/fairness/runWithLease.ts';

const redis = createRedis(loadBootstrapConfig().REDIS_URL);
const LONG_MS = 60_000;
const WORK_MS = 20;
const WAIT_MS = 15_000;
const POLL_MS = 25;
const BACKLOG = 8;
const owned = z.object({ workspace: z.string() });
let prefix: string;
const queues: Queue[] = [];
const workers: Worker[] = [];

afterEach(async () => {
  await Promise.all(workers.splice(0).map((worker) => worker.close()));
  for (const queue of queues.splice(0)) {
    await queue.obliterate({ force: true });
    await queue.close();
  }
  const keys = await redis.keys(`${prefix}:*`);
  if (keys.length > 0) await redis.del(...keys);
});

afterAll(async () => {
  await redis.quit();
});

function queueNamed(name: string) {
  const queue = new Queue(name, { connection: redis, prefix });
  queues.push(queue);
  return queue;
}

function pause(ms: number) {
  return new Promise((done) => setTimeout(done, ms));
}

async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + WAIT_MS;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out');
    await pause(POLL_MS);
  }
}

function leasedWorker(
  queue: Queue,
  concurrency: number,
  limit: number,
  started: string[],
) {
  const worker = new Worker(
    queue.name,
    (job: Job, token) => {
      const { workspace } = owned.parse(job.data);
      return runWithLease(
        {
          redis,
          request: {
            key: `${prefix}:inflight:${queue.name}:${workspace}`,
            limit,
            leaseMs: LONG_MS,
            renewEveryMs: LONG_MS,
          },
          job,
          token,
          now: new Date(),
          onContended: () => undefined,
        },
        async () => {
          started.push(workspace);
          await pause(WORK_MS);
        },
      );
    },
    { connection: redis, prefix, concurrency },
  );
  workers.push(worker);
  return worker;
}

describe('fleet-wide fairness', () => {
  it.each([1, 2])(
    'starts a quiet workspace behind an old backlog within a bounded number of admissions at global concurrency %i',
    async (global) => {
      prefix = `test-fairness-${randomUUID()}`;
      const queue = queueNamed('classify');
      await queue.setGlobalConcurrency(global);
      for (let index = 0; index < BACKLOG; index += 1)
        await queue.add('batch', { workspace: 'a' });
      await queue.add('batch', { workspace: 'b' });
      const started: string[] = [];
      leasedWorker(queue, global, 1, started);
      leasedWorker(queue, global, 1, started);
      await until(() => started.includes('b'));
      const before = started.indexOf('b');
      expect(before).toBeLessThanOrEqual(global === 1 ? BACKLOG : global);
      expect(started).toContain('a');
    },
  );

  it('keeps spike work moving while the alert backlog is refilled', async () => {
    prefix = `test-fairness-${randomUUID()}`;
    const alerts = queueNamed('alerts');
    const spikes = queueNamed('spikes');
    await alerts.setGlobalConcurrency(1);
    await spikes.setGlobalConcurrency(1);
    let alertRuns = 0;
    const refill = new Worker(
      alerts.name,
      async () => {
        alertRuns += 1;
        await pause(WORK_MS);
        await alerts.add('batch', { workspace: 'a' });
      },
      { connection: redis, prefix },
    );
    workers.push(refill);
    for (let index = 0; index < BACKLOG; index += 1)
      await alerts.add('batch', { workspace: 'a' });
    const started: string[] = [];
    leasedWorker(spikes, 1, 1, started);
    await spikes.add('spike-project', { workspace: 'b' });
    await until(() => started.includes('b'));
    await until(() => alertRuns > BACKLOG);
  });

  it('keeps every source schedule polling while one workspace has many', async () => {
    prefix = `test-fairness-${randomUUID()}`;
    const polls = queueNamed('poll-source');
    await polls.setGlobalConcurrency(1);
    const every = 200;
    for (let index = 0; index < BACKLOG; index += 1)
      await polls.upsertJobScheduler(
        `source:a${String(index)}`,
        { every },
        { name: 'poll', data: { workspace: 'a' } },
      );
    await polls.upsertJobScheduler(
      'source:b',
      { every },
      { name: 'poll', data: { workspace: 'b' } },
    );
    const started: string[] = [];
    leasedWorker(polls, 1, 1, started);
    await until(
      () => started.filter((workspace) => workspace === 'b').length >= 2,
    );
    expect(new Set(started)).toEqual(new Set(['a', 'b']));
  });
});
