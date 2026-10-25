import { randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createLogger,
  createRedis,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase, testConfig } from '@openlisten/core/testing';
import { Queue } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  MAX_BATCH_FAILURES,
  RECOVERY_SCAN_AFTER_MS,
} from '../src/constants.ts';
import { classifyJob } from '../src/classify/classifyJob.ts';
import { classifyFamily } from '../src/dispatch/classifyFamily.ts';
import { dispatchClassify } from '../src/dispatch/dispatchClassify.ts';
import { recoverBatches } from '../src/recovery/recoverBatches.ts';
import { redriveWork } from '../src/redrive/redriveWork.ts';
import type { ClassifyDeps } from '../src/types.ts';

const { config, limits } = testConfig();
const redis = createRedis(config.REDIS_URL);
const silent = createLogger({ name: 'test', level: 'silent' });
const { batchExecutions, mentions, projects } = schema;
const LATE_MS = RECOVERY_SCAN_AFTER_MS + 60_000;
let testDb: TestDatabase;
let db: Db;
let queue: Queue;
const prefix = `test-batch-recovery-${randomUUID()}`;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  queue = new Queue('classify', { connection: redis, prefix });
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  const keys = await redis.keys(`${prefix}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

async function batchOf(count: number) {
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: `P ${randomUUID()}`,
      description: 'payments app',
    })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('no project');
  const batchId = randomUUID();
  const rows = await db
    .insert(mentions)
    .values(
      [...Array(count).keys()].map(() => ({
        projectId: project.id,
        sourceType: 'x',
        externalId: randomUUID(),
        url: `https://x.com/i/web/status/${randomUUID()}`,
        text: 'moniepoint debit me twice',
        createdAt: new Date(),
        contentHash: randomUUID(),
        classifyBatchId: batchId,
        classifyQueuedAt: new Date(Date.now() - LATE_MS),
      })),
    )
    .returning({ id: mentions.id });
  return { projectId: project.id, batchId, ids: rows.map(({ id }) => id) };
}

function jevDeps(classify: () => Promise<{ text: string }>): ClassifyDeps {
  return {
    workspaceId: DEFAULT_WORKSPACE_ID,
    db,
    redis,
    alertsQueue: queue,
    llm: null,
    jev: {
      pricePerMtok: 0,
      concurrency: 1,
      classifier: {
        model: 'jev-fake',
        classify: async () => {
          await classify();
          return {
            inputTokens: 0,
            classification: {
              relevance: 80,
              label: 'complaint',
              parentLabel: 'complaint',
              sentiment: 'negative',
              summary: null,
              labelConfidence: 0.9,
            },
          };
        },
      },
    },
    packs: [],
    config,
    limits,
    logger: silent,
    now: () => new Date(),
    signal: new AbortController().signal,
  };
}

function recover() {
  return recoverBatches({
    db,
    redis,
    prefix,
    queue,
    family: classifyFamily,
    workspaceId: DEFAULT_WORKSPACE_ID,
    now: new Date(),
    logger: silent,
  });
}

async function rowsOf(ids: string[]) {
  return db.select().from(mentions).where(inArray(mentions.id, ids));
}

async function claimOf(batchId: string) {
  const [row] = await db
    .select()
    .from(batchExecutions)
    .where(
      and(
        eq(batchExecutions.family, 'classify'),
        eq(batchExecutions.batchId, batchId),
      ),
    );
  return row;
}

describe('batch execution claims', () => {
  it('blocks a stalled rerun while the first attempt has a paid request in flight, and leaves its rows to it', async () => {
    const batch = await batchOf(1);
    let calls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let enter: () => void = () => undefined;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const deps = jevDeps(async () => {
      calls += 1;
      enter();
      await gate;
      return { text: 'done' };
    });
    const job = { projectId: batch.projectId, mentionIds: batch.ids };
    const first = classifyJob(deps, batch.batchId, job, {
      token: randomUUID(),
      final: true,
    });
    await entered;
    expect(
      await classifyJob(deps, batch.batchId, job, {
        token: randomUUID(),
        final: true,
      }),
    ).toEqual({ status: 'blocked' });
    await dispatchClassify(db, queue, config, () => new Date(), [
      DEFAULT_WORKSPACE_ID,
    ]);
    expect(
      await redriveWork(
        db,
        {
          workspaceId: DEFAULT_WORKSPACE_ID,
          family: 'classify',
          projectId: batch.projectId,
          acceptUncertain: true,
        },
        new Date(),
      ),
    ).toEqual({ status: 'done', rows: 0, identities: 0 });
    expect((await rowsOf(batch.ids))[0]?.classifyBatchId).toBe(batch.batchId);
    release();
    await first;
    expect(calls).toBe(1);
    expect((await rowsOf(batch.ids))[0]?.label).toBe('complaint');
    expect(await claimOf(batch.batchId)).toMatchObject({ state: 'finished' });
  });

  it('makes no request for a batch whose rows were released before it started', async () => {
    const batch = await batchOf(1);
    await db
      .update(mentions)
      .set(classifyFamily.release())
      .where(inArray(mentions.id, batch.ids));
    let calls = 0;
    const deps = jevDeps(() => {
      calls += 1;
      return Promise.resolve({ text: 'done' });
    });
    expect(
      await classifyJob(
        deps,
        batch.batchId,
        { projectId: batch.projectId, mentionIds: batch.ids },
        { token: randomUUID(), final: true },
      ),
    ).toEqual({ status: 'stale' });
    expect(calls).toBe(0);
  });
});

describe('recoverBatches', () => {
  it('releases a never-claimed stranded batch, quarantines one at the failure limit, and holds a running one as uncertain', async () => {
    const stranded = await batchOf(1);
    const poisoned = await batchOf(1);
    await db
      .update(mentions)
      .set({ classifyFailures: MAX_BATCH_FAILURES })
      .where(inArray(mentions.id, poisoned.ids));
    const running = await batchOf(1);
    await db.insert(batchExecutions).values({
      family: 'classify',
      batchId: running.batchId,
      projectId: running.projectId,
      generation: 1,
      token: randomUUID(),
      state: 'running',
      updatedAt: new Date(),
    });
    await recover();
    await recover();
    expect((await rowsOf(stranded.ids))[0]).toMatchObject({
      classifyBatchId: null,
      classifyQueuedAt: null,
      classifyHeldAt: null,
    });
    expect((await rowsOf(poisoned.ids))[0]).toMatchObject({
      classifyHeldReason: 'quarantined',
    });
    expect((await rowsOf(running.ids))[0]).toMatchObject({
      classifyBatchId: running.batchId,
      classifyHeldReason: 'uncertain',
    });
    expect(await claimOf(running.batchId)).toMatchObject({
      state: 'uncertain',
    });
  });

  it('keeps held rows out of dispatch until a super admin re-drives them, and refuses uncertain work without acknowledgement', async () => {
    const held = await batchOf(1);
    await db.insert(batchExecutions).values({
      family: 'classify',
      batchId: held.batchId,
      projectId: held.projectId,
      generation: 1,
      token: randomUUID(),
      state: 'uncertain',
      updatedAt: new Date(),
    });
    await db
      .update(mentions)
      .set(classifyFamily.hold('uncertain', new Date()))
      .where(inArray(mentions.id, held.ids));
    await dispatchClassify(db, queue, config, () => new Date(), [
      DEFAULT_WORKSPACE_ID,
    ]);
    expect((await rowsOf(held.ids))[0]?.classifyBatchId).toBe(held.batchId);
    const redrive = (acceptUncertain: boolean) =>
      redriveWork(
        db,
        {
          workspaceId: DEFAULT_WORKSPACE_ID,
          family: 'classify',
          projectId: held.projectId,
          acceptUncertain,
        },
        new Date(),
      );
    expect(await redrive(false)).toEqual({
      status: 'done',
      rows: 0,
      identities: 0,
    });
    expect(await redrive(true)).toEqual({
      status: 'done',
      rows: 1,
      identities: 0,
    });
    expect(await redrive(true)).toEqual({
      status: 'done',
      rows: 0,
      identities: 0,
    });
    expect((await rowsOf(held.ids))[0]).toMatchObject({
      classifyBatchId: null,
      classifyHeldAt: null,
      classifyFailures: 0,
    });
    expect(await claimOf(held.batchId)).toMatchObject({ state: 'finished' });
  });

  it('refuses a re-drive for a project outside the workspace without changing anything', async () => {
    const [other] = await db
      .insert(schema.workspaces)
      .values({ name: 'Other' })
      .returning({ id: schema.workspaces.id });
    if (other === undefined) throw new Error('no workspace');
    const held = await batchOf(1);
    expect(
      await redriveWork(
        db,
        {
          workspaceId: other.id,
          family: 'classify',
          projectId: held.projectId,
          acceptUncertain: true,
        },
        new Date(),
      ),
    ).toEqual({ status: 'mismatch' });
  });
});
