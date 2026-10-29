import { randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  BudgetExceededError,
  contentHash,
  createDb,
  createLogger,
  createRedis,
  runMigrations,
  schema,
  type Db,
  type RawMention,
  type TestDatabase,
} from '@openlisten/core';
import { createTestDatabase, testConfig } from '@openlisten/core/testing';
import { Queue, QueueEvents, UnrecoverableError, Worker } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { MS_PER_HOUR } from '../src/constants.ts';
import { dispatchClassify } from '../src/dispatch/dispatchClassify.ts';
import { pollSource } from '../src/polling/pollSource.ts';
import { prefilter } from '../src/polling/prefilter.ts';
import type { PollDeps, Poller } from '../src/types.ts';

const invented = testConfig();
const { limits } = invented;
const config = { ...invented.config, CLASSIFY_BATCH_SIZE: 2 };
const redis = createRedis(config.REDIS_URL);
let testDb: TestDatabase;
let db: Db;
let classifyQueue: Queue;
let alertsQueue: Queue;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  alertsQueue = new Queue(`test-alerts-${randomUUID()}`, { connection: redis });
  classifyQueue = new Queue(`test-classify-${randomUUID()}`, {
    connection: redis,
  });
});

afterEach(async () => {
  await db
    .update(schema.projects)
    .set({ draft: false })
    .where(eq(schema.projects.draft, true));
});

afterAll(async () => {
  await classifyQueue.obliterate({ force: true });
  await classifyQueue.close();
  await alertsQueue.obliterate({ force: true });
  await alertsQueue.close();
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

const mention = (id: string, text: string, minute = 0): RawMention => ({
  sourceType: 'fake',
  externalId: id,
  url: `https://example.com/${id}`,
  author: 'ada',
  text,
  createdAt: new Date(Date.UTC(2026, 9, 13, 12, minute)),
});

async function setup(poller: Poller) {
  const [project] = await db
    .insert(schema.projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'p',
      description: 'd',
      keywords: ['moniepoint'],
      negativeKeywords: ['job'],
    })
    .returning();
  if (!project) throw new Error('no project');
  const [source] = await db
    .insert(schema.sources)
    .values({ projectId: project.id, type: 'fake', pollIntervalMinutes: 30 })
    .returning();
  if (!source) throw new Error('no source');
  const deps: PollDeps = {
    db,
    redis,
    classifyQueue,
    alertsQueue,
    pollers: { fake: poller },
    classifierReady: true,
    config,
    limits,
    logger: createLogger({ name: 'test', level: 'silent' }),
    now: () => new Date(),
    signal: new AbortController().signal,
  };
  return { project, source, deps };
}

const returning =
  (mentions: RawMention[], nextCursor = 'next'): Poller =>
  () =>
    Promise.resolve({ mentions, nextCursor, costUsd: 0 });

async function queuedFor(projectId: string) {
  const jobs = await classifyQueue.getJobs(['waiting', 'delayed']);
  return jobs
    .map((job) => job.data as { projectId: string; mentionIds: string[] })
    .filter((data) => data.projectId === projectId);
}

describe('prefilter', () => {
  it('keeps keyword matches and drops negative keywords', () => {
    const kept = prefilter(
      [
        mention('1', 'Moniepoint debited me twice'),
        mention('2', 'Moniepoint is hiring, job link inside'),
        mention('3', 'unrelated post'),
      ],
      ['moniepoint'],
      ['job'],
    );
    expect(kept).toMatchObject([
      { mention: { externalId: '1' }, matchedKeywords: ['moniepoint'] },
    ]);
  });
});

describe('pollSource', () => {
  it('saves filtered mentions, advances the cursor and records the run', async () => {
    const { project, source, deps } = await setup(
      returning([
        mention('a', 'moniepoint app down'),
        mention('b', 'moniepoint job opening'),
        mention('c', 'nothing relevant'),
      ]),
    );
    const outcome = await pollSource(deps, source.id);
    expect(outcome).toEqual({
      status: 'polled',
      fetched: 3,
      inserted: 1,
      queued: 1,
    });
    const saved = await db
      .select()
      .from(schema.mentions)
      .where(eq(schema.mentions.projectId, project.id));
    expect(saved.map((row) => row.externalId)).toEqual(['a']);
    expect(saved[0]?.matchedKeywords).toEqual(['moniepoint']);
    expect(saved[0]?.sourceId).toBe(source.id);
    const [updated] = await db
      .select()
      .from(schema.sources)
      .where(eq(schema.sources.id, source.id));
    expect(updated?.cursor).toBe('next');
    const [run] = await db
      .select()
      .from(schema.runs)
      .where(eq(schema.runs.sourceId, source.id));
    expect(run).toMatchObject({ fetched: 3, inserted: 1, error: null });
    expect(run?.finishedAt).not.toBeNull();
  });

  it('does not save the same post twice across polls', async () => {
    const { source, deps } = await setup(
      returning([mention('a', 'moniepoint app down')]),
    );
    await pollSource(deps, source.id);
    expect(await pollSource(deps, source.id)).toMatchObject({
      inserted: 0,
      queued: 0,
    });
  });

  it('links same-text copies to the first and classifies only the first', async () => {
    const { project, source, deps } = await setup(
      returning([
        mention('first', 'Moniepoint no go refund https://t.co/a', 0),
        mention('copy', 'moniepoint  no go refund https://t.co/b', 5),
      ]),
    );
    await pollSource(deps, source.id);
    const saved = await db
      .select()
      .from(schema.mentions)
      .where(eq(schema.mentions.projectId, project.id));
    const first = saved.find((row) => row.externalId === 'first');
    const copy = saved.find((row) => row.externalId === 'copy');
    expect(first?.duplicateOf).toBeNull();
    expect(copy?.duplicateOf).toBe(first?.id);
    expect(
      (await queuedFor(project.id)).flatMap((job) => job.mentionIds),
    ).toEqual([first?.id]);
  });

  it('queues classify jobs in batches of CLASSIFY_BATCH_SIZE', async () => {
    const { project, source, deps } = await setup(
      returning(
        ['one', 'two', 'three'].map((word, index) =>
          mention(word, `moniepoint ${word}`, index),
        ),
      ),
    );
    await pollSource(deps, source.id);
    const batches = await queuedFor(project.id);
    expect(batches.map((job) => job.mentionIds.length).sort()).toEqual([1, 2]);
  });

  it('saves mentions but queues no classify work while the workspace has no classifier', async () => {
    const { project, source, deps } = await setup(
      returning([mention('quiet', 'moniepoint debited me twice')]),
    );
    expect(
      await pollSource({ ...deps, classifierReady: false }, source.id),
    ).toMatchObject({ status: 'polled', inserted: 1, queued: 0 });
    expect(await queuedFor(project.id)).toEqual([]);
    const [saved] = await db
      .select({ batch: schema.mentions.classifyBatchId })
      .from(schema.mentions)
      .where(eq(schema.mentions.projectId, project.id));
    expect(saved?.batch).toBeNull();
  });

  it('drops mentions that fail the shared schema', async () => {
    const { project, source, deps } = await setup(
      returning([
        { ...mention('bad', 'moniepoint'), url: 'javascript:alert(1)' },
        mention('good', 'moniepoint ok'),
      ]),
    );
    await pollSource(deps, source.id);
    const saved = await db
      .select()
      .from(schema.mentions)
      .where(eq(schema.mentions.projectId, project.id));
    expect(saved.map((row) => row.externalId)).toEqual(['good']);
  });

  it('skips a source that is already being polled', async () => {
    const { source, deps } = await setup(returning([]));
    await redis.set(`poll-lock:${source.id}`, 'other', 'EX', 60);
    expect(await pollSource(deps, source.id)).toEqual({ status: 'locked' });
    await redis.del(`poll-lock:${source.id}`);
  });

  it.each([
    { name: 'a setup draft', draft: true, sample: false },
    { name: 'a sample project', draft: false, sample: true },
  ])('skips a source whose project is $name', async ({ draft, sample }) => {
    let called = false;
    const { project, source, deps } = await setup(() => {
      called = true;
      return null;
    });
    await db
      .update(schema.projects)
      .set({ draft, sample })
      .where(eq(schema.projects.id, project.id));
    expect(await pollSource(deps, source.id)).toEqual({ status: 'skipped' });
    expect(called).toBe(false);
    expect(
      await db
        .select()
        .from(schema.runs)
        .where(eq(schema.runs.sourceId, source.id)),
    ).toEqual([]);
  });

  it('records a disabled source without polling', async () => {
    const { source, deps } = await setup(() => null);
    expect(await pollSource(deps, source.id)).toEqual({ status: 'disabled' });
    const [run] = await db
      .select()
      .from(schema.runs)
      .where(eq(schema.runs.sourceId, source.id));
    expect(run?.error).toBe('Source disabled: credentials missing');
  });

  it('records failures, releases the lock and keeps the cursor', async () => {
    const { source, deps } = await setup(() =>
      Promise.reject(new Error('network down')),
    );
    await expect(pollSource(deps, source.id)).rejects.toThrow('network down');
    const [run] = await db
      .select()
      .from(schema.runs)
      .where(eq(schema.runs.sourceId, source.id));
    expect(run?.error).toContain('network down');
    expect(await redis.exists(`poll-lock:${source.id}`)).toBe(0);
    const [unchanged] = await db
      .select()
      .from(schema.sources)
      .where(eq(schema.sources.id, source.id));
    expect(unchanged?.cursor).toBeNull();
  });

  it('does not retry when the budget is exhausted', async () => {
    const { source, deps } = await setup(() =>
      Promise.reject(new BudgetExceededError('x', 10)),
    );
    await expect(pollSource(deps, source.id)).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });

  it('refuses paid X reads at the cap while the source is in surge', async () => {
    let surgeActive = false;
    let paid = false;
    const { source, deps } = await setup(async (context) => {
      ({ surgeActive } = context);
      await context.budget.reserve({
        worstCaseUsd: 0.01,
        queryKey: 'q',
        operation: 'x-recent-search',
      });
      paid = true;
      return { mentions: [], nextCursor: null, costUsd: 0 };
    });
    await db
      .update(schema.sources)
      .set({ surgeUntil: new Date(Date.now() + MS_PER_HOUR) })
      .where(eq(schema.sources.id, source.id));
    await expect(
      pollSource(
        { ...deps, config: { ...config, X_MONTHLY_CAP_USD: 0 } },
        source.id,
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(surgeActive).toBe(true);
    expect(paid).toBe(false);
  });

  it('runs a queued poll job through a BullMQ worker into a classify job', async () => {
    const { project, source, deps } = await setup(
      returning([mention('queued', 'moniepoint through the queue')]),
    );
    const pollQueue = new Queue(`test-poll-${randomUUID()}`, {
      connection: redis,
    });
    const events = new QueueEvents(pollQueue.name, { connection: redis });
    const worker = new Worker(
      pollQueue.name,
      async (job) =>
        pollSource(deps, (job.data as { sourceId: string }).sourceId),
      { connection: redis },
    );
    try {
      await events.waitUntilReady();
      const job = await pollQueue.add('poll', { sourceId: source.id });
      await job.waitUntilFinished(events, 15_000);
      expect(await queuedFor(project.id)).toHaveLength(1);
    } finally {
      await worker.close();
      await events.close();
      await pollQueue.obliterate({ force: true });
      await pollQueue.close();
    }
  });
});

describe('pollSource under failure and concurrency', () => {
  it('still queues classification when queuing failed after the save', async () => {
    const { project, source, deps } = await setup(
      returning([mention('delivery', 'moniepoint delivery failure')]),
    );
    const spy = vi
      .spyOn(classifyQueue, 'addBulk')
      .mockRejectedValueOnce(new Error('Redis unavailable'));
    await expect(pollSource(deps, source.id)).rejects.toThrow(
      'Redis unavailable',
    );
    spy.mockRestore();
    await pollSource(deps, source.id);
    expect(
      (await queuedFor(project.id)).flatMap((job) => job.mentionIds),
    ).toHaveLength(1);
  });

  it('renews its lease so a slow poll is never overlapped', async () => {
    let finish: (cursor: string) => void = () => undefined;
    const { source, deps } = await setup(
      () =>
        new Promise((resolve) => {
          finish = (cursor) => {
            resolve({ mentions: [], nextCursor: cursor, costUsd: 0 });
          };
        }),
    );
    deps.config = { ...deps.config, POLL_LOCK_SECONDS: 1 };
    const first = pollSource(deps, source.id);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(await pollSource(deps, source.id)).toEqual({ status: 'locked' });
    finish('older');
    await first;
  });

  it('discards a poll that lost its lease instead of rewinding the cursor', async () => {
    let finish: (cursor: string) => void = () => undefined;
    let calls = 0;
    const { source, deps } = await setup(() => {
      calls += 1;
      return calls === 1
        ? new Promise((resolve) => {
            finish = (cursor) => {
              resolve({ mentions: [], nextCursor: cursor, costUsd: 0 });
            };
          })
        : Promise.resolve({ mentions: [], nextCursor: 'newer', costUsd: 0 });
    });
    const first = pollSource(deps, source.id);
    await vi.waitFor(() => {
      expect(calls).toBe(1);
    });
    await redis.del(`poll-lock:${source.id}`);
    expect(await pollSource(deps, source.id)).toMatchObject({
      status: 'polled',
    });
    finish('older');
    await expect(first).rejects.toThrow('lost its lease');
    const [updated] = await db
      .select()
      .from(schema.sources)
      .where(eq(schema.sources.id, source.id));
    expect(updated?.cursor).toBe('newer');
  });

  it('elects exactly one original across concurrent sources', async () => {
    const { project, source, deps } = await setup((context) =>
      Promise.resolve({
        mentions: [
          mention(context.source.id, 'moniepoint concurrent duplicate'),
        ],
        nextCursor: 'next',
        costUsd: 0,
      }),
    );
    const [second] = await db
      .insert(schema.sources)
      .values({ projectId: project.id, type: 'fake', pollIntervalMinutes: 30 })
      .returning();
    if (!second) throw new Error('no second source');
    await db.execute(
      sql`create function test_pause() returns trigger language plpgsql as $$ begin perform pg_sleep(0.2); return new; end; $$`,
    );
    await db.execute(
      sql`create trigger test_pause before insert on mentions for each row execute function test_pause()`,
    );
    try {
      await Promise.all([
        pollSource(deps, source.id),
        pollSource(deps, second.id),
      ]);
      const saved = await db
        .select()
        .from(schema.mentions)
        .where(eq(schema.mentions.projectId, project.id));
      expect(saved).toHaveLength(2);
      expect(saved.filter((row) => row.duplicateOf === null)).toHaveLength(1);
    } finally {
      await db.execute(sql`drop trigger test_pause on mentions`);
      await db.execute(sql`drop function test_pause()`);
    }
  });

  it('keeps batch identity when queuing succeeded but marking did not', async () => {
    const { project, source, deps } = await setup(
      returning([
        mention('outbox-a', 'moniepoint outbox a', 1),
        mention('outbox-b', 'moniepoint outbox b', 2),
      ]),
    );
    const realAdd = classifyQueue.addBulk.bind(classifyQueue);
    const spy = vi
      .spyOn(classifyQueue, 'addBulk')
      .mockImplementationOnce(async (jobs) => {
        await realAdd(jobs);
        throw new Error('crash after enqueue');
      });
    await expect(pollSource(deps, source.id)).rejects.toThrow(
      'crash after enqueue',
    );
    spy.mockRestore();
    await db.insert(schema.mentions).values({
      ...mention('outbox-c', 'moniepoint outbox c', 0),
      projectId: project.id,
      sourceId: source.id,
      contentHash: 'earlier-unrelated-content',
    });
    await dispatchClassify(db, classifyQueue, config, () => new Date(), [
      DEFAULT_WORKSPACE_ID,
    ]);
    const ids = (await queuedFor(project.id)).flatMap((job) => job.mentionIds);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
  });

  it('discards a poll whose lock was taken over, even with no cursor change', async () => {
    let finish: () => void = () => undefined;
    let started = false;
    const { source, deps } = await setup(
      () =>
        new Promise((resolve) => {
          started = true;
          finish = () => {
            resolve({ mentions: [], nextCursor: null, costUsd: 0 });
          };
        }),
    );
    const first = pollSource(deps, source.id);
    await vi.waitFor(() => {
      expect(started).toBe(true);
    });
    await redis.set(`poll-lock:${source.id}`, 'new-owner', 'EX', 60);
    finish();
    try {
      await expect(first).rejects.toThrow('lost its lease');
    } finally {
      await redis.del(`poll-lock:${source.id}`);
    }
  });

  it('copies an already-classified original onto a later duplicate', async () => {
    const { project, source, deps } = await setup(
      returning([mention('late-copy', 'moniepoint late copy text', 30)]),
    );
    const [original] = await db
      .insert(schema.mentions)
      .values({
        ...mention('early-original', 'Moniepoint late copy text', 0),
        projectId: project.id,
        sourceId: source.id,
        contentHash: contentHash('Moniepoint late copy text'),
        label: 'complaint',
        parentLabel: 'complaint',
        sentiment: 'negative',
        relevance: 70,
        summary: 'complaint',
        classifiedAt: new Date(),
      })
      .returning({ id: schema.mentions.id });
    await pollSource(deps, source.id);
    const [copy] = await db
      .select()
      .from(schema.mentions)
      .where(eq(schema.mentions.externalId, 'late-copy'));
    expect(copy).toMatchObject({
      duplicateOf: original?.id,
      label: 'complaint',
      relevance: 70,
    });
    expect(copy?.classifiedAt).not.toBeNull();
  });
});
