import { randomBytes, randomUUID } from 'node:crypto';

import {
  createDb,
  createLogger,
  createRedis,
  loadBootstrapConfig,
  runMigrations,
  schema,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { Job, Queue, Worker } from 'bullmq';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  OUTSTANDING_PER_WORKSPACE,
  REGISTRY_MAX_WORKSPACES,
  TICK_PROJECTS_PER_WORKSPACE,
} from '../src/constants.ts';
import { outstandingKey } from '../src/project-jobs/outstandingKey.ts';
import { reconcileOutstanding } from '../src/project-jobs/reconcileOutstanding.ts';
import { reserveOccurrence } from '../src/project-jobs/reserveOccurrence.ts';
import { runProjectJob } from '../src/project-jobs/runProjectJob.ts';
import { scheduleProjectJobs } from '../src/project-jobs/scheduleProjectJobs.ts';
import { createRuntimeRegistry } from '../src/runtime/createRuntimeRegistry.ts';
import { projectJobSchema } from '../src/schemas.ts';
import type {
  ProjectJobDeps,
  ProjectJobFamily,
  Runtime,
} from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const env = { ...testEnv(), ENCRYPTION_KEY: KEY };
const redis = createRedis(loadBootstrapConfig().REDIS_URL);
const silent = createLogger({ name: 'test', level: 'silent' });
const LONG_MS = 60_000;
const FAST_BACKOFF_MS = 1;
const WAIT_MS = 5000;
const POLL_MS = 50;
let testDb: TestDatabase;
let db: Db;
let prefix: string;
const queues: Queue[] = [];
const workers: Worker[] = [];

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db, env);
});

afterEach(async () => {
  await Promise.all(workers.splice(0).map((worker) => worker.close()));
  for (const queue of queues.splice(0)) {
    await queue.obliterate({ force: true });
    await queue.close();
  }
  const keys = await redis.keys(`${prefix}:*`);
  if (keys.length > 0) await redis.del(...keys);
});

afterAll(async () => {
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

function projectOf(job: Job): string {
  return projectJobSchema.parse(job.data).projectId;
}

function freshQueue() {
  prefix = `test-project-jobs-${randomUUID()}`;
  const queue = new Queue('briefs', { connection: redis, prefix });
  queues.push(queue);
  return queue;
}

async function workspaceWith(projects: number) {
  const [workspace] = await db
    .insert(schema.workspaces)
    .values({ name: `W ${randomUUID()}` })
    .returning({ id: schema.workspaces.id });
  if (workspace === undefined) throw new Error('no workspace');
  const rows = await db
    .insert(schema.projects)
    .values(
      [...Array(projects).keys()].map((index) => ({
        workspaceId: workspace.id,
        name: `P ${String(index)}`,
        description: 'd',
      })),
    )
    .returning({ id: schema.projects.id });
  return { id: workspace.id, projects: rows.map((row) => row.id) };
}

function registry() {
  return createRuntimeRegistry({
    db,
    env,
    logger: silent,
    now: () => new Date(),
    encryptionKey: KEY,
    maxWorkspaces: REGISTRY_MAX_WORKSPACES,
  });
}

async function runtimesFor(ids: string[]) {
  const all = await registry().ready();
  return all.filter((runtime) => ids.includes(runtime.workspaceId));
}

function family(queue: Queue): ProjectJobFamily {
  return {
    name: 'briefs',
    queue,
    plan: (project) =>
      Promise.resolve([
        { identity: `build:${project.id}`, name: 'brief-build', data: {} },
      ]),
  };
}

async function tick(queue: Queue, runtimes: Runtime[]) {
  return scheduleProjectJobs(
    { db, redis, prefix, runtimes, now: new Date() },
    family(queue),
  );
}

async function until(check: () => Promise<boolean>) {
  const deadline = Date.now() + WAIT_MS;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
}

describe('occurrence reservations', () => {
  it('reserves once per identity, holds a live identity and refuses when full', async () => {
    freshQueue();
    const key = `${prefix}:outstanding:briefs:w`;
    expect(await reserveOccurrence(redis, key, 'build:a', 'a1', 2)).toBe(
      'reserved',
    );
    expect(await reserveOccurrence(redis, key, 'build:a', 'a2', 2)).toBe(
      'held',
    );
    expect(await reserveOccurrence(redis, key, 'deliver:a', 'd1', 2)).toBe(
      'reserved',
    );
    expect(await reserveOccurrence(redis, key, 'build:b', 'b1', 2)).toBe(
      'full',
    );
  });

  it('frees only finished occurrences and never a successor, a failure or a live job', async () => {
    const queue = freshQueue();
    const key = `${prefix}:outstanding:briefs:w`;
    const delayed = await queue.add(
      'x',
      {},
      { jobId: 'delayed-1', delay: LONG_MS },
    );
    await reserveOccurrence(redis, key, 'deferred', String(delayed.id), 10);
    await reserveOccurrence(redis, key, 'enqueuing', 'not-added-yet', 10);
    await redis.hset(key, 'abandoned', 'never-added|0');
    const done = await queue.add('x', {}, { jobId: 'done-1' });
    const failed = await queue.add('x', {}, { jobId: 'failed-1', attempts: 1 });
    await reserveOccurrence(redis, key, 'done', String(done.id), 10);
    await reserveOccurrence(redis, key, 'failed', String(failed.id), 10);
    const worker = new Worker(
      queue.name,
      (job: Job): Promise<void> =>
        job.id === 'failed-1'
          ? Promise.reject(new Error('provider exhausted'))
          : Promise.resolve(),
      { connection: redis, prefix },
    );
    workers.push(worker);
    await until(
      async () =>
        (await queue.getJobState('done-1')) === 'completed' &&
        (await queue.getJobState('failed-1')) === 'failed',
    );
    expect(await reconcileOutstanding(redis, key, queue)).toBe(2);
    expect(Object.keys(await redis.hgetall(key)).sort()).toEqual([
      'deferred',
      'enqueuing',
      'failed',
    ]);
    expect(await reconcileOutstanding(redis, key, queue)).toBe(0);
  });
});

describe('scheduleProjectJobs', () => {
  it('bounds each tick and the backlog per workspace, serves a quiet workspace, and skips drafts', async () => {
    const queue = freshQueue();
    const busy = await workspaceWith(OUTSTANDING_PER_WORKSPACE + 2);
    const quiet = await workspaceWith(1);
    const [draft] = await db
      .insert(schema.projects)
      .values({
        workspaceId: quiet.id,
        name: 'Draft',
        description: 'd',
        draft: true,
      })
      .returning({ id: schema.projects.id });
    if (draft === undefined) throw new Error('no draft');
    const both = await runtimesFor([busy.id, quiet.id]);
    expect(await tick(queue, both)).toBe(TICK_PROJECTS_PER_WORKSPACE + 1);
    expect(await tick(queue, both)).toBe(TICK_PROJECTS_PER_WORKSPACE);
    expect(await tick(queue, both)).toBe(0);
    expect(await redis.hlen(outstandingKey(prefix, 'briefs', busy.id))).toBe(
      OUTSTANDING_PER_WORKSPACE,
    );
    const quietJobs = (await queue.getJobs(['prioritized', 'waiting'])).filter(
      (job) => quiet.projects.includes(projectOf(job)),
    );
    expect(quietJobs.map(projectOf)).toEqual(quiet.projects);

    const worker = new Worker(queue.name, () => Promise.resolve(), {
      connection: redis,
      prefix,
    });
    workers.push(worker);
    await until(async () => (await queue.getCompletedCount()) >= 11);
    await worker.close();
    expect(await tick(queue, both)).toBeGreaterThan(0);
    const seen = new Set(
      (await queue.getJobs(['prioritized', 'waiting', 'completed'])).map(
        projectOf,
      ),
    );
    expect(busy.projects.every((id) => seen.has(id))).toBe(true);
  });

  it('bounds each tick by projects, queueing a build and a delivery for the same project together', async () => {
    const queue = freshQueue();
    const team = await workspaceWith(TICK_PROJECTS_PER_WORKSPACE + 1);
    const runtimes = await runtimesFor([team.id]);
    const pair: ProjectJobFamily = {
      name: 'briefs',
      queue,
      plan: (project) =>
        Promise.resolve([
          { identity: `build:${project.id}`, name: 'brief-build', data: {} },
          {
            identity: `deliver:${project.id}`,
            name: 'brief-deliver',
            data: {},
          },
        ]),
    };
    const queued = await scheduleProjectJobs(
      { db, redis, prefix, runtimes, now: new Date() },
      pair,
    );
    expect(queued).toBe(OUTSTANDING_PER_WORKSPACE);
    const projects = new Set(
      (await queue.getJobs(['prioritized', 'waiting'])).map(projectOf),
    );
    expect(projects.size).toBe(TICK_PROJECTS_PER_WORKSPACE);
  });

  it('never replays an exhausted failed occurrence on a later tick', async () => {
    const queue = freshQueue();
    const team = await workspaceWith(1);
    const runtimes = (await runtimesFor([team.id])).map((runtime) => ({
      ...runtime,
      config: { ...runtime.config, POLL_BACKOFF_MS: FAST_BACKOFF_MS },
    }));
    expect(await tick(queue, runtimes)).toBe(1);
    const worker = new Worker(
      queue.name,
      (): Promise<void> => Promise.reject(new Error('paid draft failed')),
      { connection: redis, prefix },
    );
    workers.push(worker);
    await until(async () => (await queue.getFailedCount()) === 1);
    const [failed] = await queue.getJobs(['failed']);
    expect(failed?.attemptsMade).toBe(runtimes[0]?.config.POLL_JOB_ATTEMPTS);
    await worker.close();
    expect(await tick(queue, runtimes)).toBe(0);
    expect(await tick(queue, runtimes)).toBe(0);
  });
});

describe('runProjectJob', () => {
  it('lets only the current occurrence work when an old enqueue lands late', async () => {
    const queue = freshQueue();
    const team = await workspaceWith(1);
    const [projectId] = team.projects;
    if (projectId === undefined) throw new Error('no project');
    const key = outstandingKey(prefix, 'briefs', team.id);
    const identity = `build:${projectId}`;
    await redis.hset(key, identity, 'old-occurrence|0');
    expect(await reconcileOutstanding(redis, key, queue)).toBe(1);
    expect(
      await reserveOccurrence(redis, key, identity, 'new-occurrence', 10),
    ).toBe('reserved');
    await queue.add('brief-build', { projectId }, { jobId: 'new-occurrence' });
    await queue.add('brief-build', { projectId }, { jobId: 'old-occurrence' });
    const worked: string[] = [];
    const deps: ProjectJobDeps = {
      db,
      redis,
      prefix,
      registry: registry(),
      now: () => new Date(),
      lease: (name, runtime, job, token) => ({
        redis,
        request: {
          key: `${prefix}:inflight:${name}:${runtime.workspaceId}`,
          limit: 1,
          leaseMs: LONG_MS,
          renewEveryMs: LONG_MS,
        },
        job,
        token,
        now: new Date(),
        onContended: () => undefined,
      }),
    };
    const worker = new Worker(
      queue.name,
      (job: Job, token) =>
        runProjectJob(
          deps,
          job,
          token,
          { family: 'briefs', queue: 'briefs', identity, projectId },
          () => {
            worked.push(String(job.id));
            return Promise.resolve({ status: 'done' });
          },
        ),
      { connection: redis, prefix },
    );
    workers.push(worker);
    await until(async () => (await queue.getCompletedCount()) === 2);
    expect(worked).toEqual(['new-occurrence']);
    expect(await redis.hget(key, identity)).toMatch(/^new-occurrence\|/);
    expect(await redis.hlen(key)).toBe(1);
  });
});
