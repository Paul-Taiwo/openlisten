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
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { classifyJob } from '../src/classify/classifyJob.ts';
import { ProviderOutcomeError } from '../src/execution/providerOutcomeError.ts';

const { mockFinishBatch } = vi.hoisted(() => ({
  mockFinishBatch: vi.fn(),
}));

vi.mock('../src/execution/finishBatch.ts', () => ({
  finishBatch: mockFinishBatch,
}));

const { config, limits } = testConfig();
const redis = createRedis(config.REDIS_URL);
const prefix = `test-bookkeeping-${randomUUID()}`;
let testDb: TestDatabase;
let db: Db;
let queue: Queue;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  queue = new Queue('alerts', { connection: redis, prefix });
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

describe('a job whose ending cannot be recorded', () => {
  it('keeps the original provider error, logs the lost bookkeeping, and leaves the claim running for recovery', async () => {
    mockFinishBatch.mockRejectedValue(new Error('database went away'));
    const [project] = await db
      .insert(schema.projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Zuripay',
        description: 'd',
      })
      .returning({ id: schema.projects.id });
    if (project === undefined) throw new Error('no project');
    const batchId = randomUUID();
    const [row] = await db
      .insert(schema.mentions)
      .values({
        projectId: project.id,
        sourceType: 'x',
        externalId: randomUUID(),
        url: `https://x.com/i/web/status/${randomUUID()}`,
        text: 'zuripay post',
        createdAt: new Date(),
        contentHash: randomUUID(),
        classifyBatchId: batchId,
        classifyQueuedAt: new Date(),
      })
      .returning({ id: schema.mentions.id });
    if (row === undefined) throw new Error('no mention');
    const errors: unknown[] = [];
    const logger = createLogger({ name: 'test', level: 'silent' });
    vi.spyOn(logger, 'error').mockImplementation((value: unknown) => {
      errors.push(value);
    });
    const reason: unknown = await classifyJob(
      {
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
            classify: () => Promise.reject(new Error('socket hang up')),
          },
        },
        packs: [],
        config,
        limits,
        logger,
        now: () => new Date(),
        signal: new AbortController().signal,
      },
      batchId,
      { projectId: project.id, mentionIds: [row.id] },
      { token: randomUUID(), final: true },
    ).catch((error: unknown) => error);
    expect(reason).toBeInstanceOf(ProviderOutcomeError);
    expect(errors).toHaveLength(1);
    const [claim] = await db
      .select({ state: schema.batchExecutions.state })
      .from(schema.batchExecutions)
      .where(
        and(
          eq(schema.batchExecutions.family, 'classify'),
          eq(schema.batchExecutions.batchId, batchId),
        ),
      );
    expect(claim?.state).toBe('running');
    const [after] = await db
      .select({ failures: schema.mentions.classifyFailures })
      .from(schema.mentions)
      .where(eq(schema.mentions.id, row.id));
    expect(after?.failures).toBe(0);
  });
});
