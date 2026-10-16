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
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dispatchAlerts } from '../src/dispatch/dispatchAlerts.ts';
import { dispatchClassify } from '../src/dispatch/dispatchClassify.ts';
import { releaseAlertsBatch } from '../src/dispatch/releaseAlertsBatch.ts';
import { releaseClassifyBatch } from '../src/dispatch/releaseClassifyBatch.ts';

const { config } = testConfig();
const redis = createRedis(config.REDIS_URL);
const { mentions, projects, workspaces } = schema;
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

async function mentionsIn(workspaceId: string, values = {}) {
  const [project] = await db
    .insert(projects)
    .values({ workspaceId, name: `P ${randomUUID()}`, description: 'd' })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('no project');
  const rows = await db
    .insert(mentions)
    .values(
      [0, 1].map(() => ({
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

    await releaseClassifyBatch(db, first.classifyBatchId, own);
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
    await releaseAlertsBatch(db, first.alertsBatchId, own);
    expect(
      (await read(own)).every(
        (row) => row.alertsBatchId === null && row.alertsQueuedAt === null,
      ),
    ).toBe(true);
    await dispatchAlerts(db, queue, config, now, [DEFAULT_WORKSPACE_ID]);
    const [again] = await read(own);
    expect(again?.alertsQueuedAt).not.toBeNull();
  });
});
