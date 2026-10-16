import { randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createRedis,
  loadBootstrapConfig,
} from '@openlisten/core';
import { Job, Queue, Worker } from 'bullmq';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { MAX_DEFERRALS } from '../src/constants.ts';
import { settleAdmission } from '../src/runtime/settleAdmission.ts';
import { jobDataSchema } from '../src/schemas.ts';
import type { WorkspaceAdmission } from '../src/types.ts';

const redis = createRedis(loadBootstrapConfig().REDIS_URL);
const open: { queue: Queue; worker: Worker }[] = [];
const WAIT_MS = 5000;
const POLL_MS = 50;

afterEach(async () => {
  for (const { queue, worker } of open.splice(0)) {
    await worker.close();
    await queue.obliterate({ force: true });
    await queue.close();
  }
});

afterAll(async () => {
  await redis.quit();
});

async function run(
  admission: Exclude<WorkspaceAdmission, { kind: 'run' }>,
  data: Record<string, unknown>,
) {
  const queue = new Queue(`test-settle-${randomUUID()}`, { connection: redis });
  const released: string[] = [];
  const results: unknown[] = [];
  const worker = new Worker(
    queue.name,
    async (job: Job, token) => {
      const result = await settleAdmission(
        job,
        token,
        admission,
        () => {
          released.push(String(job.id));
          return Promise.resolve();
        },
        new Date(),
      );
      results.push(result);
      return result;
    },
    { connection: redis },
  );
  open.push({ queue, worker });
  const job = await queue.add('work', data, { attempts: 2 });
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const state = await job.getState();
    if (state === 'delayed' || state === 'completed' || state === 'failed')
      break;
    if (Date.now() > deadline) throw new Error(`stuck in ${state}`);
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  const fresh = await Job.fromId(queue, String(job.id));
  if (fresh === undefined) throw new Error('job missing');
  return {
    state: await fresh.getState(),
    data: jobDataSchema.parse(fresh.data),
    attemptsMade: fresh.attemptsMade,
    released,
    results,
  };
}

describe('settleAdmission', () => {
  const deferred: WorkspaceAdmission = {
    kind: 'defer',
    workspaceId: DEFAULT_WORKSPACE_ID,
    reason: 'locked',
  };

  it('delays a deferred job without spending an attempt or releasing its work', async () => {
    const outcome = await run(deferred, { projectId: 'p' });
    expect(outcome.state).toBe('delayed');
    expect(outcome.data).toEqual({ projectId: 'p', deferrals: 1 });
    expect(outcome.attemptsMade).toBe(0);
    expect(outcome.released).toEqual([]);
  });

  it('releases the work once a job has been deferred the most times allowed', async () => {
    const outcome = await run(deferred, { deferrals: MAX_DEFERRALS });
    expect(outcome.state).toBe('completed');
    expect(outcome.results).toEqual([{ status: 'expired' }]);
    expect(outcome.released).toHaveLength(1);
  });

  it.each([['not-a-number'], [-1], [1.5]])(
    'fails a job whose deferral count is malformed (%o) without delaying or releasing it',
    async (deferrals) => {
      const outcome = await run(deferred, { projectId: 'p', deferrals });
      expect(outcome.state).toBe('failed');
      expect(outcome.data).toEqual({ projectId: 'p', deferrals });
      expect(outcome.released).toEqual([]);
    },
  );

  it('releases the work of a skipped job and completes it', async () => {
    const outcome = await run({ kind: 'skip', reason: 'suspended' }, {});
    expect(outcome.state).toBe('completed');
    expect(outcome.results).toEqual([{ status: 'skipped' }]);
    expect(outcome.released).toHaveLength(1);
  });
});
