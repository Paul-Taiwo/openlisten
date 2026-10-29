import { randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createRedis,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase, testConfig } from '@openlisten/core/testing';
import { Queue } from 'bullmq';
import { and, inArray, isNotNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { dispatchAlerts } from '../src/dispatch/dispatchAlerts.ts';
import { dispatchClassify } from '../src/dispatch/dispatchClassify.ts';
import { releaseAlertsBatch } from '../src/dispatch/releaseAlertsBatch.ts';
import { releaseClassifyBatch } from '../src/dispatch/releaseClassifyBatch.ts';
import { rotateWorkspaces } from '../src/dispatch/rotateWorkspaces.ts';
import { DISPATCH_BATCHES } from '../src/constants.ts';

const { config } = testConfig();
const redis = createRedis(config.REDIS_URL);
const { batchExecutions, mentions, projects, workspaces } = schema;
let testDb: TestDatabase;
let db: Db;
let queue: Queue;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  queue = new Queue(`test-dispatch-${randomUUID()}`, { connection: redis });
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

async function mentionsIn(
  workspaceId: string,
  values: Partial<typeof mentions.$inferInsert> = {},
  count = 2,
  flags: Pick<typeof projects.$inferInsert, 'draft' | 'sample'> = {},
) {
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId,
      name: `P ${randomUUID()}`,
      description: 'd',
      ...flags,
    })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('no project');
  const rows = await db
    .insert(mentions)
    .values(
      Array.from({ length: count }, () => ({
        projectId: project.id,
        sourceType: 'x',
        externalId: randomUUID(),
        url: `https://x.com/i/web/status/${randomUUID()}`,
        text: 'invented post',
        createdAt: new Date(),
        contentHash: randomUUID(),
        ...values,
      })),
    )
    .returning({ id: mentions.id });
  return rows.map(({ id }) => id);
}

async function read(ids: string[]) {
  return db
    .select({
      projectId: mentions.projectId,
      classifyBatchId: mentions.classifyBatchId,
      classifyQueuedAt: mentions.classifyQueuedAt,
      alertsBatchId: mentions.alertsBatchId,
      alertsQueuedAt: mentions.alertsQueuedAt,
    })
    .from(mentions)
    .where(inArray(mentions.id, ids));
}

describe('admitted dispatch', () => {
  it('batches only admitted workspaces, and a released batch is dispatched again', async () => {
    const [other] = await db
      .insert(workspaces)
      .values({ name: 'Held' })
      .returning({ id: workspaces.id });
    if (other === undefined) throw new Error('no workspace');
    const own = await mentionsIn(DEFAULT_WORKSPACE_ID);
    const held = await mentionsIn(other.id);
    const now = () => new Date();

    expect(
      await dispatchClassify(db, queue, config, now, [DEFAULT_WORKSPACE_ID]),
    ).toBe(own.length);
    expect(
      (await read(held)).every((row) => row.classifyBatchId === null),
    ).toBe(true);
    const [first] = await read(own);
    if (first === undefined || first.classifyBatchId === null)
      throw new Error('not batched');

    await releaseClassifyBatch(db, first.projectId, first.classifyBatchId, own);
    expect(
      (await read(own)).every(
        (row) => row.classifyBatchId === null && row.classifyQueuedAt === null,
      ),
    ).toBe(true);
    expect(
      await dispatchClassify(db, queue, config, now, [DEFAULT_WORKSPACE_ID]),
    ).toBe(own.length);
    const [again] = await read(own);
    expect(again?.classifyBatchId).not.toBe(first.classifyBatchId);
    expect(await dispatchClassify(db, queue, config, now, [])).toBe(0);
  });

  it.each(['running', 'uncertain'] as const)(
    'never releases its own project batch while that batch is %s',
    async (state) => {
      const own = await mentionsIn(DEFAULT_WORKSPACE_ID);
      await dispatchClassify(db, queue, config, () => new Date(), [
        DEFAULT_WORKSPACE_ID,
      ]);
      const [first] = await read(own);
      if (first === undefined || first.classifyBatchId === null)
        throw new Error('not batched');
      await db.insert(batchExecutions).values({
        family: 'classify',
        batchId: first.classifyBatchId,
        projectId: first.projectId,
        generation: 1,
        token: randomUUID(),
        state,
        updatedAt: new Date(),
      });
      await releaseClassifyBatch(
        db,
        first.projectId,
        first.classifyBatchId,
        own,
      );
      expect(
        (await read(own)).every(
          (row) => row.classifyBatchId === first.classifyBatchId,
        ),
      ).toBe(true);
    },
  );

  it('releases an alerts batch so it is dispatched again', async () => {
    const own = await mentionsIn(DEFAULT_WORKSPACE_ID, {
      label: 'complaint',
      classifiedAt: new Date(),
    });
    const now = () => new Date();
    await dispatchAlerts(db, queue, config, now, [DEFAULT_WORKSPACE_ID]);
    const [first] = await read(own);
    if (first === undefined || first.alertsBatchId === null)
      throw new Error('not batched');
    await releaseAlertsBatch(db, first.projectId, first.alertsBatchId, own);
    expect(
      (await read(own)).every(
        (row) => row.alertsBatchId === null && row.alertsQueuedAt === null,
      ),
    ).toBe(true);
    await dispatchAlerts(db, queue, config, now, [DEFAULT_WORKSPACE_ID]);
    const [again] = await read(own);
    expect(again?.alertsQueuedAt).not.toBeNull();
  });

  it('counts outstanding batches against the cap and refills as they settle', async () => {
    const [crowded] = await db
      .insert(workspaces)
      .values({ name: 'Crowded' })
      .returning({ id: workspaces.id });
    if (crowded === undefined) throw new Error('no workspace');
    const tight = {
      ...config,
      CLASSIFY_BATCH_SIZE: 1,
      WORKER_WORKSPACE_CONCURRENCY: 1,
      CLASSIFY_CONCURRENCY: 1,
    };
    const cap = DISPATCH_BATCHES;
    const ids = await mentionsIn(crowded.id, {}, cap + 10);
    const now = () => new Date();
    const [first, second] = await Promise.all([
      dispatchClassify(db, queue, tight, now, [crowded.id]),
      dispatchClassify(db, queue, tight, now, [crowded.id]),
    ]);
    const batched = async () =>
      new Set(
        (await read(ids))
          .map((row) => row.classifyBatchId)
          .filter((batch) => batch !== null),
      ).size;
    expect(await batched()).toBe(cap);
    expect(first + second).toBeGreaterThanOrEqual(cap);
    expect(await dispatchClassify(db, queue, tight, now, [crowded.id])).toBe(0);
    const done = await db
      .select({ id: mentions.id })
      .from(mentions)
      .where(
        and(inArray(mentions.id, ids), isNotNull(mentions.classifyBatchId)),
      )
      .limit(5);
    await db
      .update(mentions)
      .set({ classifiedAt: new Date() })
      .where(
        inArray(
          mentions.id,
          done.map((row) => row.id),
        ),
      );
    await dispatchClassify(db, queue, tight, now, [crowded.id]);
    expect(await batched()).toBe(cap + 5);
  });

  it('still batches a quiet workspace while a busy one is at its cap, and leaves drafts and samples alone', async () => {
    const [busy, quiet] = await db
      .insert(workspaces)
      .values([{ name: 'Busy' }, { name: 'Quiet' }])
      .returning({ id: workspaces.id });
    if (busy === undefined || quiet === undefined)
      throw new Error('no workspaces');
    const tight = {
      ...config,
      CLASSIFY_BATCH_SIZE: 1,
      WORKER_WORKSPACE_CONCURRENCY: 1,
      CLASSIFY_CONCURRENCY: 1,
    };
    await mentionsIn(busy.id, {}, DISPATCH_BATCHES + 5);
    const waiting = await mentionsIn(quiet.id, {}, 1);
    const drafted = await mentionsIn(quiet.id, {}, 1, { draft: true });
    const sampled = await mentionsIn(quiet.id, {}, 1, { sample: true });
    const now = () => new Date();
    await dispatchClassify(db, queue, tight, now, [busy.id]);
    await dispatchClassify(db, queue, tight, now, [busy.id, quiet.id]);
    const [row] = await read(waiting);
    expect(row?.classifyBatchId).not.toBeNull();
    const [draft] = await read(drafted);
    expect(draft?.classifyBatchId).toBeNull();
    const [sample] = await read(sampled);
    expect(sample?.classifyBatchId).toBeNull();
  });

  it('never dispatches settled alerts again and does not count them as outstanding', async () => {
    const [team] = await db
      .insert(workspaces)
      .values({ name: 'Settled' })
      .returning({ id: workspaces.id });
    if (team === undefined) throw new Error('no workspace');
    const settled = await mentionsIn(team.id, {
      label: 'complaint',
      classifiedAt: new Date(),
      alertsBatchId: randomUUID(),
      alertsQueuedAt: new Date(),
      alertsSettledAt: new Date(),
    });
    const fresh = await mentionsIn(team.id, {
      label: 'complaint',
      classifiedAt: new Date(),
    });
    const now = () => new Date();
    expect(await dispatchAlerts(db, queue, config, now, [team.id])).toBe(
      fresh.length,
    );
    const before = await read(settled);
    await dispatchAlerts(db, queue, config, now, [team.id]);
    expect(await read(settled)).toEqual(before);
  });
});

describe('dispatch stamping', () => {
  it('never stamps a batch that was released before its queued time was written', async () => {
    const [team] = await db
      .insert(workspaces)
      .values({ name: 'Racing' })
      .returning({ id: workspaces.id });
    if (team === undefined) throw new Error('no workspace');
    const ids = await mentionsIn(team.id);
    const now = () => new Date();
    const add = vi.spyOn(queue, 'addBulk').mockImplementationOnce(async () => {
      await db
        .update(mentions)
        .set({ classifyBatchId: null, classifyQueuedAt: null })
        .where(inArray(mentions.id, ids));
      return [];
    });
    await dispatchClassify(db, queue, config, now, [team.id]);
    add.mockRestore();
    expect(
      (await read(ids)).every(
        (row) => row.classifyBatchId === null && row.classifyQueuedAt === null,
      ),
    ).toBe(true);
    await dispatchClassify(db, queue, config, now, [team.id]);
    expect(
      (await read(ids)).every(
        (row) => row.classifyBatchId !== null && row.classifyQueuedAt !== null,
      ),
    ).toBe(true);
  });
});

describe('rotateWorkspaces', () => {
  it('serves every workspace in turn when there are more than one tick allows', async () => {
    const key = `test-rotate-${randomUUID()}`;
    const all = ['c', 'a', 'b'];
    try {
      expect(await rotateWorkspaces(redis, key, all, 2)).toEqual(['a', 'b']);
      expect(await rotateWorkspaces(redis, key, all, 2)).toEqual(['c', 'a']);
      expect(await rotateWorkspaces(redis, key, all, 2)).toEqual(['b', 'c']);
      expect(await rotateWorkspaces(redis, key, ['b', 'd'], 2)).toEqual([
        'b',
        'd',
      ]);
    } finally {
      await redis.del(key);
    }
  });
});
