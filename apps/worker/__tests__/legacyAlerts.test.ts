import { randomBytes, randomUUID } from 'node:crypto';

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
import {
  createTestDatabase,
  testConfig,
  testEnv,
} from '@openlisten/core/testing';
import {
  connectedLinearTransport,
  refreshLinearGrant,
  addRoute,
} from '@openlisten/outputs';
import { Job, Queue, Worker } from 'bullmq';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { RECOVERY_SCAN_AFTER_MS } from '../src/constants.ts';
import { alertsJob } from '../src/alerts/alertsJob.ts';
import { alertsFamily } from '../src/dispatch/alertsFamily.ts';
import { recoverBatches } from '../src/recovery/recoverBatches.ts';
import type { OutputClient } from '../src/types.ts';

const key = randomBytes(32).toString('base64');
const { config } = testConfig({}, { ...testEnv(), ENCRYPTION_KEY: key });
const redis = createRedis(config.REDIS_URL);
const silent = createLogger({ name: 'test', level: 'silent' });
const { deliveries, mentions, projects } = schema;
const LATE_MS = RECOVERY_SCAN_AFTER_MS + 60_000;
const WAIT_MS = 5000;
const POLL_MS = 25;
const prefix = `test-legacy-alerts-${randomUUID()}`;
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
  const keys = await redis.keys(`${prefix}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

async function until(check: () => Promise<boolean>) {
  const deadline = Date.now() + WAIT_MS;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
}

describe('legacy alert batches after the upgrade', () => {
  it('keeps live legacy work, releases finished or missing work without counting a failure, and never re-sends a recorded delivery', async () => {
    const [project] = await db
      .insert(projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Zuripay',
        description: 'payments app',
      })
      .returning({ id: projects.id });
    if (project === undefined) throw new Error('no project');
    const routeId = await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: project.id,
        match: {},
        output: { kind: 'slack', webhookUrl: 'https://hooks.slack.com/legacy' },
      }),
    );
    await db
      .update(schema.routes)
      .set({ createdAt: null })
      .where(eq(schema.routes.id, routeId));
    const legacy = async (state: string) => {
      const batchId = randomUUID();
      const [row] = await db
        .insert(mentions)
        .values({
          projectId: project.id,
          sourceType: 'x',
          externalId: randomUUID(),
          url: `https://x.com/i/web/status/${randomUUID()}`,
          text: `legacy ${state}`,
          createdAt: new Date(Date.now() - LATE_MS),
          contentHash: randomUUID(),
          label: 'complaint',
          parentLabel: 'complaint',
          sentiment: 'negative',
          relevance: 90,
          classifiedAt: new Date(Date.now() - LATE_MS),
          alertsBatchId: batchId,
          alertsQueuedAt: new Date(Date.now() - LATE_MS),
        })
        .returning({ id: mentions.id });
      if (row === undefined) throw new Error('no mention');
      return { batchId, id: row.id };
    };
    const waiting = await legacy('waiting');
    const completed = await legacy('completed');
    const failed = await legacy('failed');
    const missing = await legacy('missing');
    const partial = await legacy('partial');
    await db.insert(deliveries).values({
      routeId,
      mentionId: partial.id,
      status: 'sent',
      updatedAt: new Date(),
    });
    await queue.add('alerts', {}, { jobId: completed.batchId });
    await queue.add('alerts', {}, { jobId: failed.batchId, attempts: 1 });
    await queue.add('alerts', {}, { jobId: partial.batchId });
    const worker = new Worker(
      queue.name,
      (job: Job): Promise<void> =>
        job.id === failed.batchId
          ? Promise.reject(new Error('old failure'))
          : Promise.resolve(),
      { connection: redis, prefix },
    );
    await until(
      async () =>
        (await queue.getJobState(completed.batchId)) === 'completed' &&
        (await queue.getJobState(partial.batchId)) === 'completed' &&
        (await queue.getJobState(failed.batchId)) === 'failed',
    );
    await worker.close();
    await queue.add('alerts', {}, { jobId: waiting.batchId });

    await recoverBatches({
      db,
      redis,
      prefix,
      queue,
      family: alertsFamily,
      workspaceId: DEFAULT_WORKSPACE_ID,
      now: new Date(),
      logger: silent,
    });
    const rows = await db
      .select()
      .from(mentions)
      .where(
        inArray(mentions.id, [
          waiting.id,
          completed.id,
          failed.id,
          missing.id,
          partial.id,
        ]),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(waiting.id)?.alertsBatchId).toBe(waiting.batchId);
    for (const released of [completed, failed, missing, partial])
      expect(byId.get(released.id)).toMatchObject({
        alertsBatchId: null,
        alertsQueuedAt: null,
        alertsSettledAt: null,
        alertsFailures: 0,
      });

    const sent: string[][] = [];
    const outputs: OutputClient = {
      sendDigest: (output, digest) => {
        sent.push(digest.mentions.map((mention) => mention.id));
        return Promise.resolve();
      },
      createLinearIssue: () => Promise.reject(new Error('unexpected')),
      sendSpikeAlert: () => Promise.reject(new Error('unexpected')),
      sendBrief: () => Promise.reject(new Error('unexpected')),
      sendBriefEmail: () => Promise.reject(new Error('unexpected')),
      connectedLinearTransport,
      refreshLinearGrant,
    };
    const batchId = randomUUID();
    const redispatched = [completed.id, failed.id, missing.id, partial.id];
    await db
      .update(mentions)
      .set({ alertsBatchId: batchId })
      .where(inArray(mentions.id, redispatched));
    await alertsJob(
      {
        db,
        outputs,
        config,
        logger: silent,
        now: () => new Date(),
        signal: new AbortController().signal,
      },
      batchId,
      { projectId: project.id, mentionIds: redispatched },
      { token: randomUUID(), final: true },
    );
    expect(sent.flat().sort()).toEqual(
      [completed.id, failed.id, missing.id].sort(),
    );
    const settled = await db
      .select({ at: mentions.alertsSettledAt })
      .from(mentions)
      .where(inArray(mentions.id, redispatched));
    expect(settled.every(({ at }) => at !== null)).toBe(true);
  });
});
