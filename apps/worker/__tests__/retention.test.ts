import { randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createLogger,
  createRedis,
  loadBootstrapConfig,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { Queue } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { HISTORY_RETENTION_MS } from '../src/constants.ts';
import { outstandingKey } from '../src/project-jobs/outstandingKey.ts';
import { redriveWork } from '../src/redrive/redriveWork.ts';
import { pruneHistory } from '../src/retention/pruneHistory.ts';
import { pruneOutstanding } from '../src/retention/pruneOutstanding.ts';

const redis = createRedis(loadBootstrapConfig().REDIS_URL);
const silent = createLogger({ name: 'test', level: 'silent' });
const prefix = `test-retention-${randomUUID()}`;
const { batchExecutions, projectJobHeads, projectJobRuns, projects } = schema;
const OLD = new Date(Date.now() - HISTORY_RETENTION_MS - 86_400_000);
let testDb: TestDatabase;
let db: Db;
const queues: Queue[] = [];

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

afterAll(async () => {
  for (const queue of queues) {
    await queue.obliterate({ force: true });
    await queue.close();
  }
  const keys = await redis.keys(`${prefix}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

async function project() {
  const [row] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: `P ${randomUUID()}`,
      description: 'd',
    })
    .returning({ id: projects.id });
  if (row === undefined) throw new Error('no project');
  return row.id;
}

describe('pruneHistory', () => {
  it('removes old finished claims and released runs, but keeps the latest run, uncertain work and recent history', async () => {
    const projectId = await project();
    const claim = (state: 'finished' | 'uncertain', updatedAt: Date) => ({
      family: 'classify' as const,
      batchId: randomUUID(),
      projectId,
      generation: 1,
      token: randomUUID(),
      state,
      updatedAt,
    });
    const oldFinished = claim('finished', OLD);
    const oldUncertain = claim('uncertain', OLD);
    const recentFinished = claim('finished', new Date());
    await db
      .insert(batchExecutions)
      .values([oldFinished, oldUncertain, recentFinished]);
    await db
      .insert(projectJobHeads)
      .values({ projectId, kind: 'build', nextGeneration: 4 });
    const run = (generation: number, state: 'succeeded' | 'uncertain') => ({
      occurrenceId: `build:${projectId}:${randomUUID()}`,
      projectId,
      kind: 'build' as const,
      generation,
      state,
      disposition: state === 'succeeded' ? ('released' as const) : null,
      updatedAt: OLD,
    });
    const oldest = run(1, 'succeeded');
    const stuck = run(2, 'uncertain');
    const latest = run(3, 'succeeded');
    await db.insert(projectJobRuns).values([oldest, stuck, latest]);

    expect(await pruneHistory(db, new Date())).toBe(2);
    const claims = await db
      .select({ batchId: batchExecutions.batchId })
      .from(batchExecutions)
      .where(eq(batchExecutions.projectId, projectId));
    expect(claims.map(({ batchId }) => batchId).sort()).toEqual(
      [oldUncertain.batchId, recentFinished.batchId].sort(),
    );
    const runs = await db
      .select({ id: projectJobRuns.occurrenceId })
      .from(projectJobRuns)
      .where(eq(projectJobRuns.projectId, projectId));
    expect(runs.map(({ id }) => id).sort()).toEqual(
      [stuck.occurrenceId, latest.occurrenceId].sort(),
    );
  });
});

describe('pruneOutstanding', () => {
  it('keeps the overflow of an oversized scan page and considers every key once', async () => {
    const spikes = new Queue('spikes', { connection: redis, prefix });
    queues.push(spikes);
    const orphans = [...Array(150).keys()].map(() =>
      outstandingKey(prefix, 'spikes', randomUUID()),
    );
    for (const orphan of orphans) await redis.hset(orphan, 'spike:x', 'x:1|0');
    const scan = vi.spyOn(redis, 'scan').mockResolvedValueOnce(['0', orphans]);
    const deps = {
      db,
      redis,
      prefix,
      queues: { briefs: spikes, spikes, suggestions: spikes },
      logger: silent,
    };
    try {
      expect(await pruneOutstanding(deps)).toBe(100);
      expect(await pruneOutstanding(deps)).toBe(50);
      expect(scan).toHaveBeenCalledTimes(1);
    } finally {
      scan.mockRestore();
    }
    for (const orphan of orphans) expect(await redis.exists(orphan)).toBe(0);
  });

  it('removes job slots only for a workspace that no longer exists', async () => {
    const spikes = new Queue('spikes', { connection: redis, prefix });
    queues.push(spikes);
    const gone = randomUUID();
    const goneKey = outstandingKey(prefix, 'spikes', gone);
    const liveKey = outstandingKey(prefix, 'spikes', DEFAULT_WORKSPACE_ID);
    await redis.hset(goneKey, 'spike:x', 'spike:x:1|0');
    await redis.hset(liveKey, 'spike:y', 'spike:y:1|0');
    await redis.hset(`${prefix}:outstanding:spikes:not-a-uuid`, 'a', 'b|0');
    const deps = {
      db,
      redis,
      prefix,
      queues: { briefs: spikes, spikes, suggestions: spikes },
      logger: silent,
    };
    let pruned = await pruneOutstanding(deps);
    while ((await redis.get(`${prefix}:outstanding-scan`)) !== '0')
      pruned += await pruneOutstanding(deps);
    expect(pruned).toBe(1);
    expect(await redis.exists(goneKey)).toBe(0);
    expect(await redis.exists(liveKey)).toBe(1);
  });
});

describe('project re-drive', () => {
  it('unblocks a quarantined head and clears its failures, once', async () => {
    const projectId = await project();
    await db.insert(projectJobHeads).values({
      projectId,
      kind: 'spike',
      failures: 3,
      lastFailedGeneration: 1,
      blockedAt: new Date(),
      blockedReason: 'quarantined',
    });
    const redrive = () =>
      redriveWork(
        db,
        {
          workspaceId: DEFAULT_WORKSPACE_ID,
          family: 'spikes',
          projectId,
          acceptUncertain: false,
        },
        new Date(),
      );
    expect(await redrive()).toEqual({ status: 'done', rows: 0, identities: 1 });
    expect(await redrive()).toEqual({ status: 'done', rows: 0, identities: 0 });
    const [head] = await db
      .select()
      .from(projectJobHeads)
      .where(
        and(
          eq(projectJobHeads.projectId, projectId),
          inArray(projectJobHeads.kind, ['spike']),
        ),
      );
    expect(head).toMatchObject({ blockedAt: null, failures: 0 });
  });
});
