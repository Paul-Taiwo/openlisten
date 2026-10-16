import { randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  SETTINGS_ROW_ID,
  createDb,
  createLogger,
  createQueues,
  createRedis,
  loadBootstrapConfig,
  loadPacks,
  runMigrations,
  schema,
  writeOperatorSettings,
  type Db,
  type QueueName,
  type TestDatabase,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { Queue, Worker } from 'bullmq';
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
  SPIKE_CHECK_SCHEDULER_ID,
  SYNC_SCHEDULER_ID,
} from '../src/constants.ts';
import { awaitFleetLimits } from '../src/knobs/awaitFleetLimits.ts';
import { reconcileKnobs } from '../src/knobs/reconcileKnobs.ts';
import { warnUnavailablePacks } from '../src/packs/warnUnavailablePacks.ts';
import type { KnobsDeps } from '../src/types.ts';

const env = testEnv();
const redis = createRedis(loadBootstrapConfig().REDIS_URL);
const HOLD_MS = 500;
const silent = createLogger({ name: 'test', level: 'silent' });
const allow = () => Promise.resolve(true);
let testDb: TestDatabase;
let db: Db;
const opened: { queues: Record<QueueName, Queue>; workers: Worker[] }[] = [];

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db);
});

afterEach(async () => {
  for (const { queues, workers } of opened.splice(0)) {
    await Promise.all(workers.map((worker) => worker.close()));
    for (const queue of Object.values(queues)) {
      await queue.obliterate({ force: true });
      await queue.close();
    }
  }
});

afterAll(async () => {
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

function workerProcess(prefix = `test-knobs-${randomUUID()}`): KnobsDeps {
  const queues = createQueues(redis, prefix);
  const worker = (name: QueueName) =>
    new Worker(name, () => Promise.resolve(), {
      connection: redis,
      prefix,
      autorun: false,
    });
  const workers = { poll: worker('poll-source'), classify: worker('classify') };
  opened.push({ queues, workers: [workers.poll, workers.classify] });
  return {
    db,
    env,
    redis,
    lockKey: `${prefix}:knobs-lock`,
    queues,
    workers,
    packs: { current: [] },
    logger: silent,
  };
}

async function save(set: Record<string, string>) {
  const [row] = await db
    .select({ revision: schema.instanceSettings.revision })
    .from(schema.instanceSettings)
    .where(eq(schema.instanceSettings.id, SETTINGS_ROW_ID));
  expect(
    await writeOperatorSettings(
      db,
      env,
      {
        set,
        clear: [],
        limits: {},
        clearLimits: [],
        email: null,
        revision: row?.revision ?? 0,
      },
      new Date(),
      allow,
    ),
  ).toEqual({ status: 'ok' });
}

describe('reconcileKnobs', () => {
  it('applies operator concurrency and intervals, replacing an old cron under the same id', async () => {
    await save({ WORKER_POLL_CONCURRENCY: '3', SCHEDULE_SYNC_SECONDS: '45' });
    const deps = workerProcess();
    await deps.queues['poll-source'].upsertJobScheduler(
      SYNC_SCHEDULER_ID,
      { pattern: '0 8 * * *', tz: 'Africa/Lagos' },
      { name: 'sync' },
    );
    expect(await reconcileKnobs(deps)).toMatchObject({ status: 'reconciled' });
    expect(await deps.queues['poll-source'].getGlobalConcurrency()).toBe(3);
    expect(await deps.queues.alerts.getGlobalConcurrency()).toBe(1);
    expect(deps.workers.poll.concurrency).toBe(3);
    const sync =
      await deps.queues['poll-source'].getJobScheduler(SYNC_SCHEDULER_ID);
    expect(sync).toMatchObject({ every: 45_000 });
    expect(sync?.pattern).toBeUndefined();
    expect(await reconcileKnobs(deps)).toMatchObject({ changed: 0 });
  });

  it('moves the spike check from the alerts queue to its own queue', async () => {
    const deps = workerProcess();
    await deps.queues.alerts.upsertJobScheduler(
      SPIKE_CHECK_SCHEDULER_ID,
      { every: 300_000 },
      { name: 'spike-check' },
    );
    await reconcileKnobs(deps);
    expect(
      await deps.queues.alerts.getJobScheduler(SPIKE_CHECK_SCHEDULER_ID),
    ).toBeUndefined();
    expect(
      await deps.queues.spikes.getJobScheduler(SPIKE_CHECK_SCHEDULER_ID),
    ).toBeDefined();
  });

  it('applies a later change without a restart', async () => {
    const deps = workerProcess();
    await reconcileKnobs(deps);
    await save({ CLASSIFY_CONCURRENCY: '4', SPIKE_CHECK_MINUTES: '7' });
    expect(await reconcileKnobs(deps)).toMatchObject({ changed: 2 });
    expect(await deps.queues.classify.getGlobalConcurrency()).toBe(4);
    expect(deps.workers.classify.concurrency).toBe(4);
  });

  it('retries a partial apply on the next run', async () => {
    const deps = workerProcess();
    const failing = vi
      .spyOn(deps.queues.classify, 'setGlobalConcurrency')
      .mockRejectedValueOnce(new Error('redis blip'));
    await save({ CLASSIFY_CONCURRENCY: '5' });
    await expect(reconcileKnobs(deps)).rejects.toThrow('redis blip');
    expect(await redis.get(deps.lockKey)).toBeNull();
    failing.mockRestore();
    await reconcileKnobs(deps);
    expect(await deps.queues.classify.getGlobalConcurrency()).toBe(5);
  });

  it('lets a second process set its own workers while another holds the shared apply', async () => {
    const prefix = `test-knobs-${randomUUID()}`;
    const first = workerProcess(prefix);
    const second = workerProcess(prefix);
    await save({ WORKER_POLL_CONCURRENCY: '6' });
    await reconcileKnobs(first);
    await redis.set(first.lockKey, 'someone-else', 'PX', 5000);
    try {
      expect(await reconcileKnobs(second)).toEqual({
        status: 'reconciled',
        shared: false,
        changed: 0,
      });
      expect(second.workers.poll.concurrency).toBe(6);
    } finally {
      await redis.del(first.lockKey);
    }
  });

  it('applies the newest settings once when two processes reconcile together', async () => {
    const prefix = `test-knobs-${randomUUID()}`;
    const first = workerProcess(prefix);
    const second = workerProcess(prefix);
    await reconcileKnobs(first);
    await save({ WORKER_POLL_CONCURRENCY: '2' });
    await save({ WORKER_POLL_CONCURRENCY: '7' });
    const outcomes = await Promise.all([
      reconcileKnobs(first),
      reconcileKnobs(second),
    ]);
    expect(
      outcomes.filter(
        (outcome) => outcome.status === 'reconciled' && outcome.shared,
      ),
    ).toHaveLength(1);
    expect(await first.queues['poll-source'].getGlobalConcurrency()).toBe(7);
    expect(first.workers.poll.concurrency).toBe(7);
    expect(second.workers.poll.concurrency).toBe(7);
  });

  it('keeps the last applied knobs while operator settings are invalid', async () => {
    const deps = workerProcess();
    await reconcileKnobs(deps);
    const before = await deps.queues['poll-source'].getGlobalConcurrency();
    const [row] = await db
      .select({ value: schema.instanceSettings.value })
      .from(schema.instanceSettings)
      .where(eq(schema.instanceSettings.id, SETTINGS_ROW_ID));
    await db
      .update(schema.instanceSettings)
      .set({ value: '{"broken"' })
      .where(eq(schema.instanceSettings.id, SETTINGS_ROW_ID));
    try {
      expect(await reconcileKnobs(deps)).toEqual({ status: 'unavailable' });
      expect(await deps.queues['poll-source'].getGlobalConcurrency()).toBe(
        before,
      );
    } finally {
      await db
        .update(schema.instanceSettings)
        .set({ value: row?.value ?? '' })
        .where(eq(schema.instanceSettings.id, SETTINGS_ROW_ID));
    }
  });

  it('stops applying shared changes once it no longer owns the lock', async () => {
    const deps = workerProcess();
    await save({ WORKER_POLL_CONCURRENCY: '8', SCHEDULE_SYNC_SECONDS: '50' });
    vi.spyOn(
      deps.queues['poll-source'],
      'setGlobalConcurrency',
    ).mockImplementationOnce(async () => {
      await redis.set(deps.lockKey, 'successor', 'PX', 5000);
      return 0;
    });
    try {
      expect(await reconcileKnobs(deps)).toMatchObject({ shared: false });
      expect(await redis.get(deps.lockKey)).toBe('successor');
      expect(
        await deps.queues['poll-source'].getJobScheduler(SYNC_SCHEDULER_ID),
      ).toBeUndefined();
    } finally {
      await redis.del(deps.lockKey);
    }
  });
});

describe('pack warnings after a live pack change', () => {
  it('warns from the current operator pack set, and keeps the last good set when a new one fails to load', async () => {
    await db.delete(schema.projects);
    await db.insert(schema.projects).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'payments app',
      packs: ['ng'],
    });
    const deps = workerProcess();
    deps.packs.current = await loadPacks(['ng']);
    try {
      expect(await warnUnavailablePacks(db, deps.packs.current, silent)).toBe(
        0,
      );
      await save({ REGION_PACKS: '' });
      await reconcileKnobs(deps);
      expect(deps.packs.current).toEqual([]);
      expect(await warnUnavailablePacks(db, deps.packs.current, silent)).toBe(
        1,
      );
      await save({ REGION_PACKS: 'ng' });
      await reconcileKnobs(deps);
      expect(deps.packs.current.map((pack) => pack.id)).toEqual(['ng']);
      await save({ REGION_PACKS: 'zz' });
      await reconcileKnobs(deps);
      expect(deps.packs.current.map((pack) => pack.id)).toEqual(['ng']);
      expect(await warnUnavailablePacks(db, deps.packs.current, silent)).toBe(
        0,
      );
    } finally {
      await save({ REGION_PACKS: 'ng' });
      await db.delete(schema.projects);
    }
  });
});

describe('awaitFleetLimits', () => {
  it('holds every starting process until the fleet limits exist, then lets them all start', async () => {
    await save({ WORKER_POLL_CONCURRENCY: '3', CLASSIFY_CONCURRENCY: '2' });
    const prefix = `test-knobs-${randomUUID()}`;
    const contenders = [workerProcess(prefix), workerProcess(prefix)];
    const [first] = contenders;
    if (first === undefined) throw new Error('no process');
    await redis.set(first.lockKey, 'initializer', 'PX', 30_000);
    const passed: boolean[] = [];
    const waiting = contenders.map((deps) =>
      awaitFleetLimits(deps, { attempts: 100, delayMs: 50 }).then((ready) => {
        passed.push(ready);
        return ready;
      }),
    );
    await new Promise((done) => setTimeout(done, HOLD_MS));
    expect(passed).toEqual([]);
    expect(await first.queues.alerts.getGlobalConcurrency()).toBeNull();
    await redis.del(first.lockKey);
    expect(await Promise.all(waiting)).toEqual([true, true]);
    const { queues } = first;
    expect(await queues['poll-source'].getGlobalConcurrency()).toBe(3);
    expect(await queues.classify.getGlobalConcurrency()).toBe(2);
    const fixed: QueueName[] = ['alerts', 'spikes', 'briefs', 'suggestions'];
    for (const name of fixed)
      expect(await queues[name].getGlobalConcurrency()).toBe(1);
  });

  it('never lets a process start while instance settings are invalid', async () => {
    const deps = workerProcess();
    const [row] = await db
      .select({ value: schema.instanceSettings.value })
      .from(schema.instanceSettings)
      .where(eq(schema.instanceSettings.id, SETTINGS_ROW_ID));
    await db
      .update(schema.instanceSettings)
      .set({ value: '{"broken"' })
      .where(eq(schema.instanceSettings.id, SETTINGS_ROW_ID));
    try {
      expect(await awaitFleetLimits(deps, { attempts: 3, delayMs: 10 })).toBe(
        false,
      );
    } finally {
      await db
        .update(schema.instanceSettings)
        .set({ value: row?.value ?? '' })
        .where(eq(schema.instanceSettings.id, SETTINGS_ROW_ID));
    }
  });
});
