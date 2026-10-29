import { randomBytes, randomUUID } from 'node:crypto';

import {
  WorkStoppedError,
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
import { and, eq } from 'drizzle-orm';

import {
  ENQUEUE_GRACE_MS,
  OUTSTANDING_PER_WORKSPACE,
  REGISTRY_MAX_WORKSPACES,
  TICK_PROJECTS_PER_WORKSPACE,
} from '../src/constants.ts';
import { outstandingKey } from '../src/project-jobs/outstandingKey.ts';
import { claimRun } from '../src/project-jobs/claimRun.ts';
import { occurrenceIdentity } from '../src/project-jobs/occurrenceIdentity.ts';
import { reconcileOutstanding } from '../src/project-jobs/reconcileOutstanding.ts';
import { recordRunOutcome } from '../src/project-jobs/recordRunOutcome.ts';
import { reserveRun } from '../src/project-jobs/reserveRun.ts';
import { reserveOccurrence } from '../src/project-jobs/reserveOccurrence.ts';
import { runProjectJob } from '../src/project-jobs/runProjectJob.ts';
import { scheduleProjectJobs } from '../src/project-jobs/scheduleProjectJobs.ts';
import { createRuntimeRegistry } from '../src/runtime/createRuntimeRegistry.ts';
import { redriveWork } from '../src/redrive/redriveWork.ts';
import { projectJobSchema } from '../src/schemas.ts';
import { ProviderOutcomeError } from '../src/execution/providerOutcomeError.ts';
import type {
  ProjectExecution,
  ProjectJobDeps,
  ProjectJobFamily,
  ProjectWork,
  RunScope,
  Runtime,
} from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const env = { ...testEnv(), ENCRYPTION_KEY: KEY };
const redis = createRedis(loadBootstrapConfig().REDIS_URL);
const silent = createLogger({ name: 'test', level: 'silent' });
const LONG_MS = 60_000;
const FAST_BACKOFF_MS = 1;
const PAST_GRACE_MS = 120_000;
const PAST_COOLDOWN_MS = 3_700_000;
const RETRIES = 3;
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
        {
          kind: 'build',
          identity: occurrenceIdentity('build', project.id),
          name: 'brief-build',
          data: {},
        },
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

  it("frees only its own workspace's stale reservation and leaves the other's", async () => {
    const queue = freshQueue();
    const [alpha, bravo] = [randomUUID(), randomUUID()];
    const keys = [alpha, bravo].map((workspaceId) =>
      outstandingKey(prefix, 'briefs', workspaceId),
    );
    for (const key of keys)
      expect(
        await reserveOccurrence(redis, key, 'build:p', randomUUID(), 2),
      ).toBe('reserved');
    const [alphaKey, bravoKey] = keys;
    if (alphaKey === undefined || bravoKey === undefined)
      throw new Error('setup');
    const bravoBefore = await redis.hgetall(bravoKey);
    expect(
      await reconcileOutstanding(
        db,
        redis,
        alphaKey,
        queue,
        'briefs',
        alpha,
        new Date(Date.now() + ENQUEUE_GRACE_MS),
      ),
    ).toBe(1);
    expect(await redis.hlen(alphaKey)).toBe(0);
    expect(await redis.hgetall(bravoKey)).toEqual(bravoBefore);
    expect(await redis.hlen(bravoKey)).toBe(1);
  });
});

function jobDeps(): ProjectJobDeps {
  return {
    db,
    redis,
    prefix,
    registry: registry(),
    now: () => new Date(),
    logger: silent,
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
}

async function occurrence(scope: RunScope) {
  const occurrenceId = `${occurrenceIdentity(scope.kind, scope.projectId)}:${randomUUID()}`;
  expect(await reserveRun(db, scope, occurrenceId, new Date())).toBe(true);
  return occurrenceId;
}

async function runOf(occurrenceId: string) {
  const [row] = await db
    .select()
    .from(schema.projectJobRuns)
    .where(eq(schema.projectJobRuns.occurrenceId, occurrenceId));
  return row;
}

async function headOf(scope: RunScope) {
  const [row] = await db
    .select()
    .from(schema.projectJobHeads)
    .where(
      and(
        eq(schema.projectJobHeads.projectId, scope.projectId),
        eq(schema.projectJobHeads.kind, scope.kind),
      ),
    );
  return row;
}

async function scopeIn(): Promise<RunScope> {
  const team = await workspaceWith(1);
  const [projectId] = team.projects;
  if (projectId === undefined) throw new Error('no project');
  return { family: 'briefs', workspaceId: team.id, projectId, kind: 'build' };
}

async function claimed(scope: RunScope, occurrenceId: string, token: string) {
  const key = outstandingKey(prefix, scope.family, scope.workspaceId);
  await reserveOccurrence(
    redis,
    key,
    occurrenceIdentity(scope.kind, scope.projectId),
    occurrenceId,
    OUTSTANDING_PER_WORKSPACE,
  );
  return claimRun(
    db,
    redis,
    prefix,
    scope,
    occurrenceIdentity(scope.kind, scope.projectId),
    occurrenceId,
    token,
    new Date(),
  );
}

function runner(
  queue: Queue,
  work: (execution: ProjectExecution) => Promise<ProjectWork<unknown>>,
) {
  const deps = jobDeps();
  workers.push(
    new Worker(
      queue.name,
      (job: Job, token) =>
        runProjectJob(
          deps,
          job,
          token,
          {
            family: 'briefs',
            queue: 'briefs',
            kind: 'build',
            projectId: projectOf(job),
          },
          (...[, , execution]) => work(execution),
        ),
      { connection: redis, prefix },
    ),
  );
}

function worker(queue: Queue, worked: string[]) {
  const deps = jobDeps();
  const started = new Worker(
    queue.name,
    (job: Job, token) =>
      runProjectJob(
        deps,
        job,
        token,
        {
          family: 'briefs',
          queue: 'briefs',
          kind: 'build',
          projectId: projectOf(job),
        },
        () => {
          worked.push(String(job.id));
          return Promise.resolve({
            executed: true,
            result: { status: 'done' },
          });
        },
      ),
    { connection: redis, prefix },
  );
  workers.push(started);
}

async function enqueued(queue: Queue, scope: RunScope, attempts: number) {
  const occurrenceId = await occurrence(scope);
  const key = outstandingKey(prefix, scope.family, scope.workspaceId);
  await redis.del(key);
  await reserveOccurrence(
    redis,
    key,
    occurrenceIdentity(scope.kind, scope.projectId),
    occurrenceId,
    OUTSTANDING_PER_WORKSPACE,
  );
  await queue.add(
    'brief-build',
    { projectId: scope.projectId },
    { jobId: occurrenceId, attempts },
  );
  return occurrenceId;
}

async function settled(queue: Queue, occurrenceId: string) {
  await until(async () =>
    ['completed', 'failed'].includes(await queue.getJobState(occurrenceId)),
  );
}

describe('durable project runs', () => {
  it('claims a reserved run once, blocks a second attempt, and treats a cancelled or missing run as stale', async () => {
    freshQueue();
    const scope = await scopeIn();
    const occurrenceId = await occurrence(scope);
    expect(await claimed(scope, occurrenceId, randomUUID())).toBe('claimed');
    expect(await claimed(scope, occurrenceId, randomUUID())).toBe('blocked');
    expect(
      await claimRun(
        db,
        redis,
        prefix,
        scope,
        occurrenceIdentity(scope.kind, scope.projectId),
        `${occurrenceIdentity(scope.kind, scope.projectId)}:pruned`,
        randomUUID(),
        new Date(),
      ),
    ).toBe('stale');
  });

  it('records outcomes only for the owning token, and an older success never resets a newer failure', async () => {
    freshQueue();
    const scope = await scopeIn();
    const older = await occurrence(scope);
    const newer = await occurrence(scope);
    const olderToken = randomUUID();
    const newerToken = randomUUID();
    await claimed(scope, older, olderToken);
    await db
      .update(schema.projectJobRuns)
      .set({ state: 'running', token: newerToken })
      .where(eq(schema.projectJobRuns.occurrenceId, newer));
    expect(
      await recordRunOutcome(
        db,
        scope,
        newer,
        randomUUID(),
        'succeeded',
        new Date(),
      ),
    ).toBe(false);
    expect(
      await recordRunOutcome(
        db,
        scope,
        newer,
        newerToken,
        'failed_provider',
        new Date(),
      ),
    ).toBe(true);
    expect(
      await recordRunOutcome(
        db,
        scope,
        older,
        olderToken,
        'succeeded',
        new Date(),
      ),
    ).toBe(true);
    expect(await headOf(scope)).toMatchObject({ failures: 1 });
  });
});

describe('reconcileOutstanding', () => {
  async function held(scope: RunScope, state: string) {
    const occurrenceId = await occurrence(scope);
    await reserveOccurrence(
      redis,
      outstandingKey(prefix, scope.family, scope.workspaceId),
      occurrenceIdentity(scope.kind, scope.projectId),
      occurrenceId,
      OUTSTANDING_PER_WORKSPACE,
    );
    if (state !== 'reserved')
      await db
        .update(schema.projectJobRuns)
        .set({
          state: state === 'reserved' ? 'reserved' : 'running',
          token: randomUUID(),
        })
        .where(eq(schema.projectJobRuns.occurrenceId, occurrenceId));
    return occurrenceId;
  }

  function reconcile(queue: Queue, scope: RunScope, offset: number) {
    return reconcileOutstanding(
      db,
      redis,
      outstandingKey(prefix, scope.family, scope.workspaceId),
      queue,
      scope.family,
      scope.workspaceId,
      new Date(Date.now() + offset),
    );
  }

  it('leaves a fresh reservation alone, then cancels it for good once it never started', async () => {
    const queue = freshQueue();
    const scope = await scopeIn();
    const occurrenceId = await held(scope, 'reserved');
    expect(await reconcile(queue, scope, 0)).toBe(0);
    expect(await reconcile(queue, scope, PAST_GRACE_MS)).toBe(1);
    expect(await runOf(occurrenceId)).toMatchObject({ state: 'cancelled' });
    expect(await claimed(scope, occurrenceId, randomUUID())).toBe('stale');
  });

  it('holds a run that vanished while running as uncertain and blocks re-planning', async () => {
    const queue = freshQueue();
    const scope = await scopeIn();
    const occurrenceId = await held(scope, 'running');
    expect(await reconcile(queue, scope, 0)).toBe(1);
    expect(await runOf(occurrenceId)).toMatchObject({ state: 'uncertain' });
    expect(await headOf(scope)).toMatchObject({ blockedReason: 'uncertain' });
    const runtimes = await runtimesFor([scope.workspaceId]);
    expect(await tick(queue, runtimes)).toBe(0);
  });

  it('quarantines at the failure limit and releases a smaller failure only after the cooldown', async () => {
    const queue = freshQueue();
    const scope = await scopeIn();
    const failed = await held(scope, 'running');
    await db
      .update(schema.projectJobRuns)
      .set({ state: 'failed_provider', failedAt: new Date() })
      .where(eq(schema.projectJobRuns.occurrenceId, failed));
    await db
      .update(schema.projectJobHeads)
      .set({ failures: 1 })
      .where(
        and(
          eq(schema.projectJobHeads.projectId, scope.projectId),
          eq(schema.projectJobHeads.kind, scope.kind),
        ),
      );
    expect(await reconcile(queue, scope, 0)).toBe(0);
    expect(await reconcile(queue, scope, PAST_COOLDOWN_MS)).toBe(1);
    expect(await runOf(failed)).toMatchObject({ disposition: 'released' });

    const exhausted = await held(scope, 'running');
    await db
      .update(schema.projectJobRuns)
      .set({ state: 'failed_provider', failedAt: new Date() })
      .where(eq(schema.projectJobRuns.occurrenceId, exhausted));
    await db
      .update(schema.projectJobHeads)
      .set({ failures: 3 })
      .where(
        and(
          eq(schema.projectJobHeads.projectId, scope.projectId),
          eq(schema.projectJobHeads.kind, scope.kind),
        ),
      );
    const [first, second] = await Promise.all([
      reconcile(queue, scope, 0),
      reconcile(queue, scope, 0),
    ]);
    expect(first + second).toBe(1);
    expect(await runOf(exhausted)).toMatchObject({
      disposition: 'quarantined',
    });
    expect(await headOf(scope)).toMatchObject({
      blockedReason: 'quarantined',
      failures: 3,
    });
  });
});

describe('redriveWork for project jobs', () => {
  it('releases an uncertain run only when a super admin acknowledges it', async () => {
    freshQueue();
    const scope = await scopeIn();
    const uncertain = await occurrence(scope);
    const failed = await occurrence(scope);
    await db
      .update(schema.projectJobRuns)
      .set({ state: 'uncertain' })
      .where(eq(schema.projectJobRuns.occurrenceId, uncertain));
    await db
      .update(schema.projectJobRuns)
      .set({ state: 'failed_provider', failedAt: new Date() })
      .where(eq(schema.projectJobRuns.occurrenceId, failed));
    const quarantine = () =>
      db
        .update(schema.projectJobHeads)
        .set({ blockedAt: new Date(), blockedReason: 'quarantined' })
        .where(
          and(
            eq(schema.projectJobHeads.projectId, scope.projectId),
            eq(schema.projectJobHeads.kind, scope.kind),
          ),
        );
    const redrive = (acceptUncertain: boolean) =>
      redriveWork(
        db,
        {
          workspaceId: scope.workspaceId,
          family: 'briefs',
          projectId: scope.projectId,
          acceptUncertain,
        },
        new Date(),
      );
    await quarantine();
    await redrive(false);
    expect(await runOf(failed)).toMatchObject({ disposition: 'released' });
    expect(await runOf(uncertain)).toMatchObject({ disposition: null });
    expect(await headOf(scope)).toMatchObject({ blockedAt: null });
    await quarantine();
    await redrive(true);
    expect(await runOf(uncertain)).toMatchObject({ disposition: 'released' });
  });
});

describe('scheduleProjectJobs', () => {
  it('bounds each tick and the backlog per workspace, serves a quiet workspace, and skips drafts and samples', async () => {
    const queue = freshQueue();
    const busy = await workspaceWith(OUTSTANDING_PER_WORKSPACE + 2);
    const quiet = await workspaceWith(1);
    await db.insert(schema.projects).values([
      { workspaceId: quiet.id, name: 'Draft', description: 'd', draft: true },
      { workspaceId: quiet.id, name: 'Sample', description: 'd', sample: true },
    ]);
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

    worker(queue, []);
    await until(async () => (await queue.getCompletedCount()) >= 11);
    await Promise.all(workers.splice(0).map((started) => started.close()));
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
          {
            kind: 'build',
            identity: occurrenceIdentity('build', project.id),
            name: 'brief-build',
            data: {},
          },
          {
            kind: 'deliver',
            identity: occurrenceIdentity('deliver', project.id),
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
    runner(queue, () =>
      Promise.reject(
        new ProviderOutcomeError('paid draft failed', {
          cause: null,
          attributable: true,
        }),
      ),
    );
    await until(async () => (await queue.getFailedCount()) === 1);
    const [failed] = await queue.getJobs(['failed']);
    expect(failed?.attemptsMade).toBe(runtimes[0]?.config.POLL_JOB_ATTEMPTS);
    await Promise.all(workers.splice(0).map((started) => started.close()));
    const [projectId] = team.projects;
    if (projectId === undefined) throw new Error('no project');
    expect(
      await headOf({
        family: 'briefs',
        workspaceId: team.id,
        projectId,
        kind: 'build',
      }),
    ).toMatchObject({ failures: 1 });
    expect(await tick(queue, runtimes)).toBe(0);
    expect(await tick(queue, runtimes)).toBe(0);
  });
});

describe('runProjectJob', () => {
  it('lets only the current occurrence work when a cancelled one is enqueued late', async () => {
    const queue = freshQueue();
    const scope = await scopeIn();
    const old = await occurrence(scope);
    await reserveOccurrence(
      redis,
      outstandingKey(prefix, scope.family, scope.workspaceId),
      occurrenceIdentity(scope.kind, scope.projectId),
      old,
      OUTSTANDING_PER_WORKSPACE,
    );
    await reconcileOutstanding(
      db,
      redis,
      outstandingKey(prefix, scope.family, scope.workspaceId),
      queue,
      scope.family,
      scope.workspaceId,
      new Date(Date.now() + PAST_GRACE_MS),
    );
    const current = await occurrence(scope);
    await reserveOccurrence(
      redis,
      outstandingKey(prefix, scope.family, scope.workspaceId),
      occurrenceIdentity(scope.kind, scope.projectId),
      current,
      OUTSTANDING_PER_WORKSPACE,
    );
    await queue.add(
      'brief-build',
      { projectId: scope.projectId },
      { jobId: current },
    );
    await queue.add(
      'brief-build',
      { projectId: scope.projectId },
      { jobId: old },
    );
    const worked: string[] = [];
    worker(queue, worked);
    await until(async () => (await queue.getCompletedCount()) === 2);
    expect(worked).toEqual([current]);
    expect(await runOf(old)).toMatchObject({ state: 'cancelled' });
    expect(await runOf(current)).toMatchObject({ state: 'succeeded' });
  });

  it('blocks a rerun while an earlier attempt still holds the run, without taking it over', async () => {
    const queue = freshQueue();
    const scope = await scopeIn();
    const occurrenceId = await occurrence(scope);
    const first = randomUUID();
    expect(await claimed(scope, occurrenceId, first)).toBe('claimed');
    await queue.add(
      'brief-build',
      { projectId: scope.projectId },
      { jobId: occurrenceId },
    );
    const worked: string[] = [];
    worker(queue, worked);
    await until(
      async () => (await queue.getJobState(occurrenceId)) === 'delayed',
    );
    expect(worked).toEqual([]);
    expect(await runOf(occurrenceId)).toMatchObject({
      state: 'running',
      token: first,
    });
  });

  it('keeps the failure count through a no-op or a stop, and resets it only after a later real success', async () => {
    const queue = freshQueue();
    const scope = await scopeIn();
    const failed = await occurrence(scope);
    const token = randomUUID();
    await claimed(scope, failed, token);
    await recordRunOutcome(
      db,
      scope,
      failed,
      token,
      'failed_provider',
      new Date(),
    );
    const plan: (() => Promise<ProjectWork<unknown>>)[] = [
      () => Promise.resolve({ executed: false, result: null }),
      () => Promise.reject(new WorkStoppedError()),
      () => Promise.resolve({ executed: true, result: null }),
    ];
    let step = 0;
    runner(queue, () => {
      const next = plan[step];
      step += 1;
      if (next === undefined) throw new Error('unexpected run');
      return next();
    });
    const idle = await enqueued(queue, scope, 1);
    await settled(queue, idle);
    expect(await runOf(idle)).toMatchObject({ state: 'noop' });
    expect(await headOf(scope)).toMatchObject({ failures: 1 });
    const halted = await enqueued(queue, scope, 1);
    await settled(queue, halted);
    expect(await runOf(halted)).toMatchObject({ state: 'stopped' });
    expect(await headOf(scope)).toMatchObject({ failures: 1 });
    const worked = await enqueued(queue, scope, 1);
    await settled(queue, worked);
    expect(await runOf(worked)).toMatchObject({ state: 'succeeded' });
    expect(await headOf(scope)).toMatchObject({ failures: 0 });
  });

  it('holds a run as uncertain when it fails after its paid request, and never repeats the request', async () => {
    const queue = freshQueue();
    const scope = await scopeIn();
    let requests = 0;
    runner(queue, (execution) => {
      execution.requested();
      requests += 1;
      return Promise.reject(new Error('saving the result failed'));
    });
    const occurrenceId = await enqueued(queue, scope, RETRIES);
    await settled(queue, occurrenceId);
    expect(requests).toBe(1);
    expect(await runOf(occurrenceId)).toMatchObject({ state: 'uncertain' });
    expect(await headOf(scope)).toMatchObject({
      blockedReason: 'uncertain',
      failures: 0,
    });
    expect(
      await reconcileOutstanding(
        db,
        redis,
        outstandingKey(prefix, scope.family, scope.workspaceId),
        queue,
        scope.family,
        scope.workspaceId,
        new Date(Date.now() + PAST_COOLDOWN_MS),
      ),
    ).toBe(1);
    expect(await runOf(occurrenceId)).toMatchObject({ state: 'uncertain' });
    expect(await headOf(scope)).toMatchObject({ blockedReason: 'uncertain' });
    expect(await tick(queue, await runtimesFor([scope.workspaceId]))).toBe(0);
    expect(requests).toBe(1);
  });

  it('retries a failure before any paid request without counting it', async () => {
    const queue = freshQueue();
    const scope = await scopeIn();
    let attempts = 0;
    runner(queue, () => {
      attempts += 1;
      return Promise.reject(new Error('database briefly unavailable'));
    });
    const occurrenceId = await enqueued(queue, scope, RETRIES);
    await settled(queue, occurrenceId);
    expect(attempts).toBe(RETRIES);
    expect(await runOf(occurrenceId)).toMatchObject({ state: 'failed_other' });
    expect(await headOf(scope)).toMatchObject({
      blockedAt: null,
      failures: 0,
    });
  });
});
