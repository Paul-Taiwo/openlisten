import { randomUUID } from 'node:crypto';

import {
  DEFAULT_PLAN_LIMITS,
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
import { eq, inArray, sql } from 'drizzle-orm';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MS_PER_DAY, RECOVERY_SCAN_AFTER_MS } from '../src/constants.ts';
import { alertsFamily } from '../src/dispatch/alertsFamily.ts';
import { recoverBatches } from '../src/recovery/recoverBatches.ts';
import { recoveryTargets } from '../src/recovery/recoveryTargets.ts';
import { pauseIdleWorkspaces } from '../src/retention/pauseIdleWorkspaces.ts';
import { pruneRetention } from '../src/retention/pruneRetention.ts';

const {
  batchExecutions,
  briefs,
  deliveries,
  mentions,
  projects,
  routes,
  spikeDeliveries,
  spikes,
  workspaces,
} = schema;
const redis = createRedis(loadBootstrapConfig().REDIS_URL);
const prefix = `test-free-upkeep-${randomUUID()}`;
const NOW = new Date('2026-11-03T12:00:00Z');
const { retentionDays, idlePauseDays } = DEFAULT_PLAN_LIMITS.free;
const ago = (days: number) => new Date(NOW.getTime() - days * MS_PER_DAY);
let testDb: TestDatabase;
let db: Db;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

afterAll(async () => {
  const keys = await redis.keys(`${prefix}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

async function workspace(plan: 'free' | 'unlimited', lastActiveAt = NOW) {
  const [row] = await db
    .insert(workspaces)
    .values({ name: `W ${randomUUID()}`, plan, lastActiveAt })
    .returning({ id: workspaces.id });
  if (row === undefined) throw new Error('No workspace');
  const [project] = await db
    .insert(projects)
    .values({ workspaceId: row.id, name: 'P', description: 'd' })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('No project');
  return { workspaceId: row.id, projectId: project.id };
}

async function mention(projectId: string, foundAt: Date) {
  const externalId = randomUUID();
  const [row] = await db
    .insert(mentions)
    .values({
      projectId,
      sourceType: 'hn',
      externalId,
      url: `https://example.test/${externalId}`,
      text: 'invented post',
      createdAt: foundAt,
      foundAt,
      contentHash: externalId,
    })
    .returning({ id: mentions.id });
  if (row === undefined) throw new Error('No mention');
  return row.id;
}

async function untilLockWait(done: () => boolean) {
  while (!done()) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if (row !== undefined && row.waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('pruneRetention', () => {
  it('deletes Free mentions, their deliveries and briefs past retention, and leaves Unlimited and recent data', async () => {
    const free = await workspace('free');
    const unlimited = await workspace('unlimited');
    const oldFree = await mention(free.projectId, ago(retentionDays + 1));
    const newFree = await mention(free.projectId, ago(retentionDays - 1));
    const oldUnlimited = await mention(
      unlimited.projectId,
      ago(retentionDays + 1),
    );
    const [route] = await db
      .insert(routes)
      .values({
        projectId: free.projectId,
        match: {},
        outputType: 'webhook',
        outputConfig: 'invented-sealed-config',
      })
      .returning({ id: routes.id });
    if (route === undefined) throw new Error('No route');
    await db.insert(deliveries).values({
      routeId: route.id,
      mentionId: oldFree,
      status: 'sent',
      updatedAt: NOW,
    });
    await db.insert(briefs).values([
      { projectId: free.projectId, date: '2026-09-01', body: 'b', data: {} },
      { projectId: free.projectId, date: '2026-11-01', body: 'b', data: {} },
      {
        projectId: unlimited.projectId,
        date: '2026-09-01',
        body: 'b',
        data: {},
      },
    ]);

    expect(await pruneRetention(db, NOW)).toBe(2);

    const left = await db
      .select({ id: mentions.id })
      .from(mentions)
      .where(inArray(mentions.id, [oldFree, newFree, oldUnlimited]));
    expect(left.map((row) => row.id).sort()).toEqual(
      [newFree, oldUnlimited].sort(),
    );
    expect(
      await db
        .select({ id: deliveries.id })
        .from(deliveries)
        .where(eq(deliveries.mentionId, oldFree)),
    ).toEqual([]);
    const kept = await db
      .select({ projectId: briefs.projectId, date: briefs.date })
      .from(briefs);
    expect(kept).toEqual(
      expect.arrayContaining([
        { projectId: free.projectId, date: '2026-11-01' },
        { projectId: unlimited.projectId, date: '2026-09-01' },
      ]),
    );
    expect(kept).toHaveLength(2);
  });

  it('deletes Free spikes and their deliveries past retention, and leaves Unlimited and recent spikes', async () => {
    const free = await workspace('free');
    const unlimited = await workspace('unlimited');
    const spike = async (projectId: string, detectedAt: Date) => {
      const [row] = await db
        .insert(spikes)
        .values({
          projectId,
          detectedAt,
          cooldownUntil: detectedAt,
          alert: { topPosts: [{ text: 'invented post' }] },
        })
        .returning({ id: spikes.id });
      if (row === undefined) throw new Error('No spike');
      return row.id;
    };
    const oldFree = await spike(free.projectId, ago(retentionDays + 1));
    const newFree = await spike(free.projectId, ago(retentionDays - 1));
    const oldUnlimited = await spike(
      unlimited.projectId,
      ago(retentionDays + 1),
    );
    const [route] = await db
      .insert(routes)
      .values({
        projectId: free.projectId,
        match: {},
        outputType: 'webhook',
        outputConfig: 'invented-sealed-config',
      })
      .returning({ id: routes.id });
    if (route === undefined) throw new Error('No route');
    await db.insert(spikeDeliveries).values({
      spikeId: oldFree,
      routeId: route.id,
      status: 'retrying',
      updatedAt: NOW,
    });

    expect(await pruneRetention(db, NOW)).toBe(1);

    const left = await db
      .select({ id: spikes.id })
      .from(spikes)
      .where(inArray(spikes.id, [oldFree, newFree, oldUnlimited]));
    expect(left.map((row) => row.id).sort()).toEqual(
      [newFree, oldUnlimited].sort(),
    );
    expect(
      await db
        .select({ id: spikeDeliveries.id })
        .from(spikeDeliveries)
        .where(eq(spikeDeliveries.spikeId, oldFree)),
    ).toEqual([]);
  });
});

describe('pruneRetention with work in flight', () => {
  it('keeps expired mentions held by an unfinished classify or alerts batch', async () => {
    const free = await workspace('free');
    const expired = ago(retentionDays + 1);
    const classifying = await mention(free.projectId, expired);
    const alerting = await mention(free.projectId, expired);
    const settled = await mention(free.projectId, expired);
    await db
      .update(mentions)
      .set({ classifyBatchId: randomUUID() })
      .where(eq(mentions.id, classifying));
    await db
      .update(mentions)
      .set({ classifiedAt: expired, alertsBatchId: randomUUID() })
      .where(eq(mentions.id, alerting));
    await db
      .update(mentions)
      .set({
        classifiedAt: expired,
        alertsBatchId: randomUUID(),
        alertsSettledAt: expired,
      })
      .where(eq(mentions.id, settled));

    expect(await pruneRetention(db, NOW)).toBe(1);

    const left = await db
      .select({ id: mentions.id })
      .from(mentions)
      .where(inArray(mentions.id, [classifying, alerting, settled]));
    expect(left.map((row) => row.id).sort()).toEqual(
      [classifying, alerting].sort(),
    );
  });

  it('deletes nothing when an upgrade to Unlimited commits while the prune waits', async () => {
    const free = await workspace('free');
    const expired = await mention(free.projectId, ago(retentionDays + 1));
    await db.insert(briefs).values({
      projectId: free.projectId,
      date: '2026-09-01',
      body: 'b',
      data: {},
    });
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const upgrading = db.transaction(async (tx) => {
      await tx
        .update(workspaces)
        .set({ plan: 'unlimited' })
        .where(eq(workspaces.id, free.workspaceId));
      locked();
      await released;
    });
    await ready;
    let finished = false;
    const pruned = pruneRetention(db, NOW).finally(() => {
      finished = true;
    });
    await untilLockWait(() => finished);
    release();
    const [count] = await Promise.all([pruned, upgrading]);

    expect(count).toBe(0);
    expect(
      await db
        .select({ id: mentions.id })
        .from(mentions)
        .where(eq(mentions.id, expired)),
    ).toEqual([{ id: expired }]);
    expect(
      await db
        .select({ date: briefs.date })
        .from(briefs)
        .where(eq(briefs.projectId, free.projectId)),
    ).toEqual([{ date: '2026-09-01' }]);
  });
});

describe('pruneRetention brief lock', () => {
  it('keeps briefs when an upgrade to Unlimited commits while the prune waits', async () => {
    const free = await workspace('free');
    await db.insert(briefs).values({
      projectId: free.projectId,
      date: '2026-09-01',
      body: 'b',
      data: {},
    });
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const upgrading = db.transaction(async (tx) => {
      await tx
        .update(workspaces)
        .set({ plan: 'unlimited' })
        .where(eq(workspaces.id, free.workspaceId));
      locked();
      await released;
    });
    await ready;
    let finished = false;
    const pruned = pruneRetention(db, NOW).finally(() => {
      finished = true;
    });
    await untilLockWait(() => finished);
    release();
    const [count] = await Promise.all([pruned, upgrading]);

    expect(count).toBe(0);
    expect(
      await db
        .select({ date: briefs.date })
        .from(briefs)
        .where(eq(briefs.projectId, free.projectId)),
    ).toEqual([{ date: '2026-09-01' }]);
  });
});

describe('retention in a paused workspace', () => {
  it('recovers abandoned alert stamps so retention can delete them, and keeps a queued batch and an uncertain send', async () => {
    const free = await workspace('free');
    await db
      .update(workspaces)
      .set({ pausedAt: NOW })
      .where(eq(workspaces.id, free.workspaceId));
    const expired = ago(retentionDays + 1);
    const queuedAt = new Date(NOW.getTime() - RECOVERY_SCAN_AFTER_MS - 60_000);
    const stamp = async (claim: 'running' | null) => {
      const id = await mention(free.projectId, expired);
      const batchId = randomUUID();
      await db
        .update(mentions)
        .set({
          label: 'question',
          classifiedAt: expired,
          alertsBatchId: batchId,
          alertsQueuedAt: queuedAt,
        })
        .where(eq(mentions.id, id));
      if (claim !== null)
        await db.insert(batchExecutions).values({
          family: 'alerts',
          batchId,
          projectId: free.projectId,
          generation: 1,
          token: randomUUID(),
          state: claim,
          updatedAt: queuedAt,
        });
      return { id, batchId };
    };
    const abandoned = await stamp(null);
    const lostRun = await stamp('running');
    const live = await stamp(null);
    const queue = new Queue(`alerts-${randomUUID()}`, {
      connection: redis,
      prefix,
    });
    await queue.add('alerts', {}, { jobId: live.batchId });

    const targets = await recoveryTargets(db, redis, prefix, new Set());
    expect(targets).toContain(free.workspaceId);
    await recoverBatches({
      db,
      redis,
      prefix,
      queue,
      family: alertsFamily,
      workspaceId: free.workspaceId,
      now: NOW,
      logger: createLogger({ name: 'test', level: 'silent' }),
    });
    await pruneRetention(db, NOW);
    await queue.obliterate({ force: true });
    await queue.close();

    const left = await db
      .select({ id: mentions.id })
      .from(mentions)
      .where(inArray(mentions.id, [abandoned.id, lostRun.id, live.id]));
    expect(left.map((row) => row.id).sort()).toEqual(
      [lostRun.id, live.id].sort(),
    );
    const [held] = await db
      .select({ reason: mentions.alertsHeldReason })
      .from(mentions)
      .where(eq(mentions.id, lostRun.id));
    expect(held).toEqual({ reason: 'uncertain' });
  });
});

describe('pauseIdleWorkspaces', () => {
  it('pauses only Free workspaces idle past the limit, once', async () => {
    const idleFree = await workspace('free', ago(idlePauseDays + 1));
    const activeFree = await workspace('free', ago(idlePauseDays - 1));
    const idleUnlimited = await workspace('unlimited', ago(idlePauseDays + 1));

    expect(await pauseIdleWorkspaces(db, NOW)).toBe(1);
    expect(await pauseIdleWorkspaces(db, NOW)).toBe(0);

    const rows = await db
      .select({ id: workspaces.id, pausedAt: workspaces.pausedAt })
      .from(workspaces)
      .where(
        inArray(workspaces.id, [
          idleFree.workspaceId,
          activeFree.workspaceId,
          idleUnlimited.workspaceId,
        ]),
      );
    expect(
      Object.fromEntries(rows.map((row) => [row.id, row.pausedAt])),
    ).toEqual({
      [idleFree.workspaceId]: NOW,
      [activeFree.workspaceId]: null,
      [idleUnlimited.workspaceId]: null,
    });
  });
});
