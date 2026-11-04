import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_PLAN_LIMITS,
  createDb,
  createLogger,
  createRedis,
  loadBootstrapConfig,
  runMigrations,
  schema,
  writeSettings,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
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

import {
  MS_PER_MINUTE,
  REGISTRY_MAX_WORKSPACES,
  SCHEDULES_KEPT_LOG,
  SOURCE_SCHEDULER_PREFIX,
  SUGGEST_DISPATCH_JOB,
  BRIEFS_JOB,
  WORKSPACE_LOAD_FAILED_LOG,
} from '../src/constants.ts';
import { processBriefs } from '../src/briefs/processBriefs.ts';
import { syncSchedules } from '../src/polling/syncSchedules.ts';
import { createRuntimeRegistry } from '../src/runtime/createRuntimeRegistry.ts';
import { projectJobSchema } from '../src/schemas.ts';
import { processSuggestions } from '../src/suggestions/processSuggestions.ts';
import type { JobProcessor, ProcessorDeps } from '../src/types.ts';
import { processorDeps } from './fakes/processorDeps.ts';

const { failing } = vi.hoisted(() => ({ failing: new Set<string>() }));

vi.mock('../src/runtime/buildRuntime.ts', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../src/runtime/buildRuntime.ts')>();
  return {
    buildRuntime: (...args: Parameters<typeof actual.buildRuntime>) => {
      const [, , , , , , workspaceId] = args;
      if (failing.has(workspaceId))
        throw new Error('invented runtime load failure');
      return actual.buildRuntime(...args);
    },
  };
});

const KEY = randomBytes(32).toString('base64');
const env = { ...testEnv(), ENCRYPTION_KEY: KEY };
const allow = { authorize: () => Promise.resolve(true) };
const redis = createRedis(loadBootstrapConfig().REDIS_URL);
const KEPT_EVERY_MS = 999_000;
let testDb: TestDatabase;
let db: Db;
const prefix = `test-admission-${randomUUID()}`;
const queues: Queue[] = [];

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db, env);
});

afterEach(async () => {
  failing.clear();
  for (const queue of queues.splice(0)) {
    await queue.obliterate({ force: true });
    await queue.close();
  }
  await db.delete(schema.projects);
});

afterAll(async () => {
  const keys = await redis.keys(`${prefix}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

function registry() {
  return createRuntimeRegistry({
    db,
    env,
    logger: createLogger({ name: 'test', level: 'silent' }),
    now: () => new Date(),
    encryptionKey: KEY,
    maxWorkspaces: REGISTRY_MAX_WORKSPACES,
  });
}

async function workspace(
  name: string,
  values: Record<string, string> = {},
  status: 'active' | 'suspended' = 'active',
) {
  const [row] = await db
    .insert(schema.workspaces)
    .values({ name, status })
    .returning({ id: schema.workspaces.id });
  if (row === undefined) throw new Error('no workspace');
  expect(
    await writeSettings(
      db,
      env,
      row.id,
      { set: values, clear: [], revision: 0 },
      new Date(),
      allow,
    ),
  ).toBe('ok');
  return row.id;
}

async function sourceIn(workspaceId: string) {
  const [project] = await db
    .insert(schema.projects)
    .values({ workspaceId, name: `P ${randomUUID()}`, description: 'd' })
    .returning({ id: schema.projects.id });
  if (project === undefined) throw new Error('no project');
  const [source] = await db
    .insert(schema.sources)
    .values({ projectId: project.id, type: 'hn', pollIntervalMinutes: null })
    .returning({ id: schema.sources.id });
  if (source === undefined) throw new Error('no source');
  return {
    projectId: project.id,
    schedulerId: `${SOURCE_SCHEDULER_PREFIX}${source.id}`,
  };
}

describe('syncSchedules with the real registry', () => {
  it('schedules an admitted workspace with its own interval, creates nothing for a suspended one, and keeps existing schedules when a load fails', async () => {
    const queue = new Queue(`poll-${randomUUID()}`, {
      connection: redis,
      prefix,
    });
    queues.push(queue);
    const healthy = await workspace('Zuripay', { POLL_INTERVAL_MINUTES: '20' });
    const paused = await workspace('Ledgerly', {}, 'suspended');
    const broken = await workspace('Brokenly');
    failing.add(broken);
    const own = await sourceIn(healthy);
    const pausedNew = await sourceIn(paused);
    const pausedKept = await sourceIn(paused);
    const brokenKept = await sourceIn(broken);
    for (const { schedulerId } of [pausedKept, brokenKept])
      await queue.upsertJobScheduler(
        schedulerId,
        { every: KEPT_EVERY_MS },
        { name: 'poll', data: {} },
      );
    const logger = createLogger({ name: 'test', level: 'silent' });
    const error = vi.spyOn(logger, 'error');

    await syncSchedules(db, queue, registry(), new Date(), logger);

    expect(await queue.getJobScheduler(own.schedulerId)).toMatchObject({
      every: 20 * MS_PER_MINUTE,
    });
    expect(await queue.getJobScheduler(pausedNew.schedulerId)).toBeUndefined();
    for (const { schedulerId } of [pausedKept, brokenKept])
      expect(await queue.getJobScheduler(schedulerId)).toMatchObject({
        every: KEPT_EVERY_MS,
      });
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: broken }),
      SCHEDULES_KEPT_LOG,
    );
    expect(
      error.mock.calls.filter(([, message]) => message === SCHEDULES_KEPT_LOG),
    ).toHaveLength(1);
  });
});

describe('idle pause with the real registry', () => {
  it('removes the poll schedules of a paused workspace, skips its work, and brings both back once the pause clears', async () => {
    const queue = new Queue(`poll-${randomUUID()}`, {
      connection: redis,
      prefix,
    });
    queues.push(queue);
    const idle = await workspace('Idlely');
    const own = await sourceIn(idle);
    const live = registry();
    const logger = createLogger({ name: 'test', level: 'silent' });
    await syncSchedules(db, queue, live, new Date(), logger);
    expect(await queue.getJobScheduler(own.schedulerId)).toBeDefined();

    await db
      .update(schema.workspaces)
      .set({ pausedAt: new Date() })
      .where(eq(schema.workspaces.id, idle));
    expect(await live.forWorkspace(idle)).toEqual({
      kind: 'skip',
      reason: 'paused',
    });
    await syncSchedules(db, queue, live, new Date(), logger);
    expect(await queue.getJobScheduler(own.schedulerId)).toBeUndefined();

    await db
      .update(schema.workspaces)
      .set({ pausedAt: null })
      .where(eq(schema.workspaces.id, idle));
    expect((await live.forWorkspace(idle)).kind).toBe('run');
    await syncSchedules(db, queue, live, new Date(), logger);
    expect(await queue.getJobScheduler(own.schedulerId)).toBeDefined();
  });
});

describe('plan switch with the real registry', () => {
  it('rebuilds a warm runtime when the workspace moves to Free', async () => {
    const id = await workspace('Planly');
    const live = registry();
    const before = await live.forWorkspace(id);
    if (before.kind !== 'run') throw new Error('Not admitted');
    expect(before.runtime.limits.POLL_INTERVAL_FLOOR_MINUTES).toBeLessThan(
      DEFAULT_PLAN_LIMITS.free.pollFloorMinutes,
    );

    await db
      .update(schema.workspaces)
      .set({ plan: 'free' })
      .where(eq(schema.workspaces.id, id));
    const after = await live.forWorkspace(id);
    if (after.kind !== 'run') throw new Error('Not admitted');
    expect(after.runtime.limits.POLL_INTERVAL_FLOOR_MINUTES).toBe(
      DEFAULT_PLAN_LIMITS.free.pollFloorMinutes,
    );
  });
});

describe('project job planning with the real registry', () => {
  it.each([
    ['suggestions', processSuggestions, SUGGEST_DISPATCH_JOB],
    ['briefs', processBriefs, BRIEFS_JOB],
  ] satisfies [
    'suggestions' | 'briefs',
    (deps: ProcessorDeps) => JobProcessor,
    string,
  ][])(
    'plans %s only for admitted workspaces, logs a workspace whose runtime fails to load, and still serves the healthy one',
    async (queue, process, controlName) => {
      const healthy = await workspace('Zuripay');
      const paused = await workspace('Ledgerly', {}, 'suspended');
      const broken = await workspace('Brokenly');
      failing.add(broken);
      const own = await sourceIn(healthy);
      const theirs = await sourceIn(paused);
      const lost = await sourceIn(broken);
      const logger = createLogger({ name: 'test', level: 'silent' });
      const error = vi.spyOn(logger, 'error');
      const deps = processorDeps({
        db,
        redis,
        registry: createRuntimeRegistry({
          db,
          env,
          logger,
          now: () => new Date(),
          encryptionKey: KEY,
          maxWorkspaces: REGISTRY_MAX_WORKSPACES,
        }),
        prefix,
        logger,
        now: () => new Date(),
      });
      queues.push(...Object.values(deps.queues));
      const plan = process(deps);
      const control = await deps.queues[queue].add(controlName, {});
      await plan(control, undefined);

      const planned = (
        await deps.queues[queue].getJobs(['waiting', 'prioritized'])
      )
        .filter((job) => job.name !== controlName)
        .map((job) => projectJobSchema.parse(job.data).projectId);
      expect(planned).toEqual([own.projectId]);
      expect(planned).not.toContain(theirs.projectId);
      expect(planned).not.toContain(lost.projectId);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: broken }),
        WORKSPACE_LOAD_FAILED_LOG,
      );
      const [row] = await db
        .select({ suggestedAt: schema.projects.suggestedAt })
        .from(schema.projects)
        .where(eq(schema.projects.id, lost.projectId));
      expect(row?.suggestedAt).toBeNull();
    },
  );
});
