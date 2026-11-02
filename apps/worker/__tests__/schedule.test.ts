import { randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createLogger,
  loadPacks,
  createRedis,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase, testConfig } from '@openlisten/core/testing';
import { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { findProjects } from '../src/projects/findProjects.ts';
import { warnUnavailablePacks } from '../src/packs/warnUnavailablePacks.ts';
import { syncSchedules } from '../src/polling/syncSchedules.ts';
import { admitted } from './fakes/admitted.ts';

const silent = createLogger({ name: 'test', level: 'silent' });
const { config, limits } = testConfig({
  POLL_INTERVAL_MINUTES: '20',
  X_POLL_INTERVAL_MINUTES: '45',
});
const registry = {
  forWorkspace: () => Promise.resolve(admitted({ config, limits })),
};
const redis = createRedis(config.REDIS_URL);
const now = new Date('2026-10-13T12:00:00Z');
let testDb: TestDatabase;
let db: Db;
let queue: Queue;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  queue = new Queue(`test-poll-${randomUUID()}`, { connection: redis });
});

afterEach(async () => {
  await db.delete(schema.projects);
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

describe('warnUnavailablePacks', () => {
  it('warns once per live project whose chosen pack is not installed', async () => {
    const [project] = await db
      .insert(schema.projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'packs',
        description: 'd',
        packs: ['ng', 'ke'],
      })
      .returning();
    if (!project) throw new Error('no project');
    const logger = createLogger({ name: 'test', level: 'silent' });
    const warn = vi.spyOn(logger, 'warn');
    const [ng] = await loadPacks(['ng']);
    if (ng === undefined) throw new Error('no ng pack');
    expect(await warnUnavailablePacks(db, [ng], logger)).toBe(1);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toEqual({
      projectId: project.id,
      unavailable: ['ke'],
    });
  });
});

describe('syncSchedules', () => {
  it.each([
    { name: 'a setup draft', draft: true, sample: false },
    { name: 'a sample project', draft: false, sample: true },
  ])('schedules nothing for $name', async ({ name, draft, sample }) => {
    const [skipped] = await db
      .insert(schema.projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name,
        description: 'd',
        draft,
        sample,
      })
      .returning();
    if (!skipped) throw new Error('no project');
    const [source] = await db
      .insert(schema.sources)
      .values({ projectId: skipped.id, type: 'hn', pollIntervalMinutes: 30 })
      .returning();
    if (!source) throw new Error('no source');
    await syncSchedules(db, queue, registry, now, silent);
    const keys = (await queue.getJobSchedulers()).map((s) => s.key);
    expect(keys).not.toContain(`source:${source.id}`);
    expect(await findProjects(db, name)).toEqual([]);
  });

  it('keeps one scheduler per enabled source across restarts', async () => {
    const [project] = await db
      .insert(schema.projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'p',
        description: 'd',
      })
      .returning();
    if (!project) throw new Error('no project');
    const [normal, surging, disabled] = await db
      .insert(schema.sources)
      .values([
        { projectId: project.id, type: 'hn', pollIntervalMinutes: 30 },
        {
          projectId: project.id,
          type: 'x',
          pollIntervalMinutes: 30,
          surgeUntil: new Date('2026-10-13T15:00:00Z'),
        },
        {
          projectId: project.id,
          type: 'rss',
          pollIntervalMinutes: 60,
          enabled: false,
        },
      ])
      .returning();
    if (!normal || !surging || !disabled) throw new Error('no sources');

    await syncSchedules(db, queue, registry, now, silent);
    await syncSchedules(db, queue, registry, now, silent);
    const schedulers = await queue.getJobSchedulers();
    expect(schedulers.map((s) => s.key).sort()).toEqual(
      [`source:${normal.id}`, `source:${surging.id}`].sort(),
    );
    expect(
      schedulers.find((s) => s.key === `source:${surging.id}`)?.every,
    ).toBe(config.X_SURGE_POLL_INTERVAL_MINUTES * 60_000);
    expect(schedulers.find((s) => s.key === `source:${normal.id}`)?.every).toBe(
      30 * 60_000,
    );

    await db
      .update(schema.sources)
      .set({ enabled: false })
      .where(eq(schema.sources.id, normal.id));
    await syncSchedules(db, queue, registry, now, silent);
    expect((await queue.getJobSchedulers()).map((s) => s.key)).toEqual([
      `source:${surging.id}`,
    ]);
  });

  it('uses the workspace default for sources without their own interval and never polls below the floor', async () => {
    const [project] = await db
      .insert(schema.projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'defaults',
        description: 'd',
      })
      .returning();
    if (!project) throw new Error('no project');
    const [hn, x, fast] = await db
      .insert(schema.sources)
      .values([
        { projectId: project.id, type: 'hn', pollIntervalMinutes: null },
        { projectId: project.id, type: 'x', pollIntervalMinutes: null },
        { projectId: project.id, type: 'rss', pollIntervalMinutes: 1 },
      ])
      .returning();
    if (!hn || !x || !fast) throw new Error('no sources');
    await syncSchedules(db, queue, registry, now, silent);
    const every = new Map(
      (await queue.getJobSchedulers()).map((s) => [s.key, s.every]),
    );
    expect(every.get(`source:${hn.id}`)).toBe(20 * 60_000);
    expect(every.get(`source:${x.id}`)).toBe(45 * 60_000);
    expect(every.get(`source:${fast.id}`)).toBe(
      limits.POLL_INTERVAL_FLOOR_MINUTES * 60_000,
    );
  });
});
