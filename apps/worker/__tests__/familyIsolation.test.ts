import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';

import {
  approveNetworkException,
  createDb,
  createLogger,
  createRedis,
  loadBootstrapConfig,
  networkPolicyRevision,
  runMigrations,
  schema,
  writeSettings,
  type Db,
  type QueueName,
  type TestDatabase,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { addRoute, verifyWebhook } from '@openlisten/outputs';
import { Worker, type Queue } from 'bullmq';
import { eq, inArray } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { processAlerts } from '../src/alerts/processAlerts.ts';
import { acquireWorkspaceLease } from '../src/fairness/acquireWorkspaceLease.ts';
import { processBriefs } from '../src/briefs/processBriefs.ts';
import { processClassify } from '../src/classify/processClassify.ts';
import {
  BRIEFS_JOB,
  BRIEF_DELIVER_JOB,
  MAX_DEFERRALS,
  MS_PER_HOUR,
  REGISTRY_MAX_WORKSPACES,
  SPIKE_CHECK_JOB,
  SUGGEST_DISPATCH_JOB,
  TICK_PROJECTS_PER_WORKSPACE,
} from '../src/constants.ts';
import { processPoll } from '../src/polling/processPoll.ts';
import { createRuntimeRegistry } from '../src/runtime/createRuntimeRegistry.ts';
import { processSpikes } from '../src/spikes/processSpikes.ts';
import { processSuggestions } from '../src/suggestions/processSuggestions.ts';
import { projectJobSchema } from '../src/schemas.ts';
import type {
  JobProcessor,
  LeaseRequest,
  ProcessorDeps,
  WorkspaceLease,
} from '../src/types.ts';
import { processorDeps } from './fakes/processorDeps.ts';

const { mockWorkspaceFetch, requested } = vi.hoisted(() => ({
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
  requested: new Array<{ workspaceId: string; purpose: string }>(),
}));

vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation((db, workspaceId, purpose) => {
    const real = actual.workspaceFetch(db, workspaceId, purpose);
    return (input, init) => {
      requested.push({ workspaceId, purpose });
      return real(input, init);
    };
  });
  return { ...actual, workspaceFetch: mockWorkspaceFetch };
});

const KEY = randomBytes(32).toString('base64');
const env = { ...testEnv(), ENCRYPTION_KEY: KEY };
const allow = { authorize: () => Promise.resolve(true) };
const silent = createLogger({ name: 'test', level: 'silent' });
const redis = createRedis(loadBootstrapConfig().REDIS_URL);
const WAIT_MS = 15_000;
const POLL_MS = 50;
const SPIKE_POSTS = 3;
const PROJECT_JOB_TEST_MS = 60_000;
const HIGHER_SPIKE_POSTS = 6;
const HOOK_OK = 200;
const HOOK_UNAVAILABLE = 503;
const LLM_FAILURE = 500;
const now = () => new Date();
let testDb: TestDatabase;
let db: Db;
const created: string[] = [];

interface Request {
  path: string;
  body: string;
  timestamp: string;
  signature: string;
}

interface Tenant {
  id: string;
  name: string;
  port: number;
  secret: string;
  model: string;
  requests: Request[];
  spikePosts: number;
  hookStatus: number;
  server: Server;
}

const tenants: Record<'a' | 'b' | 'quiet', Tenant> = {
  a: blankTenant('Zuripay', 'model-zuripay'),
  b: blankTenant('Ledgerly', 'model-ledgerly', HIGHER_SPIKE_POSTS),
  quiet: blankTenant('Quietly', ''),
};
const opened: { queues: Queue[]; workers: Worker[]; prefixes: string[] } = {
  queues: [],
  workers: [],
  prefixes: [],
};

function blankTenant(
  name: string,
  model: string,
  spikePosts = SPIKE_POSTS,
): Tenant {
  const tenant: Tenant = {
    id: '',
    name,
    port: 0,
    secret: `invented-${name.toLowerCase()}-secret-`.padEnd(40, 'x'),
    model,
    requests: [],
    spikePosts,
    hookStatus: HOOK_OK,
    server: createServer(),
  };
  tenant.server.on('request', (request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      tenant.requests.push({
        path: request.url ?? '',
        body,
        timestamp: String(request.headers['x-openlisten-timestamp'] ?? ''),
        signature: String(request.headers['x-openlisten-signature'] ?? ''),
      });
      response.statusCode = request.url?.startsWith('/v1/')
        ? LLM_FAILURE
        : tenant.hookStatus;
      response.end('{}');
    });
  });
  return tenant;
}

async function listen(tenant: Tenant) {
  await new Promise<void>((resolve) => {
    tenant.server.listen(0, '127.0.0.1', resolve);
  });
  const address = tenant.server.address();
  if (address === null || typeof address === 'string')
    throw new Error('no port');
  tenant.port = address.port;
}

async function enrol(tenant: Tenant, superAdminId: string, values: object) {
  const [row] = await db
    .insert(schema.workspaces)
    .values({ name: tenant.name })
    .returning({ id: schema.workspaces.id });
  if (row === undefined) throw new Error('no workspace');
  tenant.id = row.id;
  expect(
    await writeSettings(
      db,
      env,
      tenant.id,
      {
        set: {
          BRIEF_TIME: '00:00',
          BRIEF_TIMEZONE: 'UTC',
          BRIEF_MIN_RELEVANCE: '50',
          LLM_MONTHLY_BUDGET_USD: '5',
          SPIKE_MIN_MENTIONS: String(tenant.spikePosts),
          SPIKE_MIN_AUTHORS: '1',
          SPIKE_BASELINE_DAYS: '1',
          SPIKE_BASELINE_MULTIPLIER: '1',
          ...values,
        },
        clear: [],
        revision: 0,
      },
      new Date(),
      allow,
    ),
  ).toBe('ok');
  const approved = await approveNetworkException(
    db,
    {
      scope: { kind: 'workspace', workspaceId: tenant.id },
      revision: await networkPolicyRevision(db, tenant.id),
      scheme: 'http',
      host: '127.0.0.1',
      port: tenant.port,
      address: '127.0.0.1',
      label: `${tenant.name} endpoint`,
    },
    new Date(),
    () => Promise.resolve(superAdminId),
  );
  if (approved.status !== 'ok') throw new Error(approved.status);
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db, env);
  await Promise.all(Object.values(tenants).map(listen));
  const [superAdmin] = await db
    .insert(schema.users)
    .values({
      email: 'isolation-super-admin@invented.example',
      passwordHash: 'invented-hash',
      superAdmin: true,
      passwordChangedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (superAdmin === undefined) throw new Error('no super admin');
  for (const tenant of [tenants.a, tenants.b])
    await enrol(tenant, superAdmin.id, {
      LLM_PROVIDER: 'ollama',
      LLM_MODEL: tenant.model,
      OLLAMA_BASE_URL: `http://127.0.0.1:${String(tenant.port)}/v1`,
      LLM_PRICE_INPUT_PER_MTOK: '1',
      LLM_PRICE_OUTPUT_PER_MTOK: '1',
    });
  await enrol(tenants.quiet, superAdmin.id, {});
});

beforeEach(async () => {
  for (const tenant of Object.values(tenants)) {
    tenant.requests.length = 0;
    tenant.hookStatus = HOOK_OK;
  }
  requested.length = 0;
  await db
    .update(schema.workspaces)
    .set({ status: 'active' })
    .where(eq(schema.workspaces.id, tenants.b.id));
});

afterEach(async () => {
  await Promise.all(opened.workers.splice(0).map((worker) => worker.close()));
  for (const queue of opened.queues.splice(0)) {
    await queue.obliterate({ force: true });
    await queue.close();
  }
  for (const prefix of opened.prefixes.splice(0)) {
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length > 0) await redis.del(...keys);
  }
});

afterAll(async () => {
  await Promise.all(
    Object.values(tenants).map(
      (tenant) =>
        new Promise((resolve) => {
          tenant.server.close(resolve);
        }),
    ),
  );
  for (const projectId of created) {
    const keys = await redis.keys(`budget:${projectId}:*`);
    if (keys.length > 0) await redis.del(...keys);
  }
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

function processors(): ProcessorDeps {
  const prefix = `test-isolation-${randomUUID()}`;
  opened.prefixes.push(prefix);
  const deps = processorDeps({
    db,
    redis,
    registry: createRuntimeRegistry({
      db,
      env,
      logger: silent,
      now,
      encryptionKey: KEY,
      maxWorkspaces: REGISTRY_MAX_WORKSPACES,
    }),
    prefix,
    logger: silent,
    now,
  });
  opened.queues.push(...Object.values(deps.queues));
  return deps;
}

function serve(deps: ProcessorDeps, queue: QueueName, process: JobProcessor) {
  const worker = new Worker(deps.queues[queue].name, process, {
    connection: redis,
    prefix: deps.queues[queue].opts.prefix,
  });
  opened.workers.push(worker);
}

async function until(check: () => Promise<boolean>) {
  const deadline = Date.now() + WAIT_MS;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
}

async function settled(queue: Queue, jobId: string) {
  await until(async () =>
    ['completed', 'failed', 'delayed'].includes(await queue.getJobState(jobId)),
  );
  return queue.getJob(jobId);
}

async function drained(queue: Queue) {
  await until(async () => {
    const counts = await queue.getJobCounts(
      'waiting',
      'active',
      'prioritized',
      'waiting-children',
    );
    return Object.values(counts).every((count) => count === 0);
  });
}

async function controlPasses() {
  const live = await db
    .select({ workspaceId: schema.projects.workspaceId })
    .from(schema.projects)
    .where(eq(schema.projects.draft, false));
  const perWorkspace = new Map<string, number>();
  for (const { workspaceId } of live)
    perWorkspace.set(workspaceId, (perWorkspace.get(workspaceId) ?? 0) + 1);
  return (
    Math.ceil(
      Math.max(0, ...perWorkspace.values()) / TICK_PROJECTS_PER_WORKSPACE,
    ) + 1
  );
}

async function project(tenant: Tenant) {
  const [row] = await db
    .insert(schema.projects)
    .values({
      workspaceId: tenant.id,
      name: `${tenant.name} ${randomUUID()}`,
      description: 'payments app',
      keywords: ['payments'],
    })
    .returning();
  if (row === undefined) throw new Error('no project');
  created.push(row.id);
  return row;
}

async function mentions(
  projectId: string,
  count: number,
  values: Partial<typeof schema.mentions.$inferInsert> = {},
) {
  const rows = await db
    .insert(schema.mentions)
    .values(
      Array.from({ length: count }, (unused, index) => ({
        projectId,
        sourceType: 'hn',
        externalId: randomUUID(),
        url: `https://news.ycombinator.com/item?id=${randomUUID()}`,
        text: `payments app debited me twice ${String(index)}`,
        author: `user${String(index)}`,
        createdAt: new Date(),
        contentHash: randomUUID(),
        ...values,
      })),
    )
    .returning({ id: schema.mentions.id });
  return rows.map(({ id }) => id);
}

function webhook(tenant: Tenant) {
  return {
    kind: 'webhook',
    url: `http://127.0.0.1:${String(tenant.port)}/hook`,
    secret: tenant.secret,
  };
}

function hooks(tenant: Tenant, marker: string) {
  return tenant.requests.filter(
    (request) => request.path === '/hook' && request.body.includes(marker),
  );
}

function llmCalls(tenant: Tenant, marker: string) {
  return tenant.requests.filter(
    (request) =>
      request.path.startsWith('/v1/') && request.body.includes(marker),
  );
}

function signedBy(request: Request, tenant: Tenant) {
  return verifyWebhook(
    tenant.secret,
    request.timestamp,
    request.body,
    request.signature,
  );
}

async function spentBy(projectId: string) {
  const rows = await db
    .select({ spent: schema.budgets.spentUsd })
    .from(schema.budgets)
    .where(eq(schema.budgets.projectId, projectId));
  return rows.reduce((total, row) => total + row.spent, 0);
}

async function suspend(tenant: Tenant) {
  await db
    .update(schema.workspaces)
    .set({ status: 'suspended' })
    .where(eq(schema.workspaces.id, tenant.id));
}

function onlyFrom(tenant: Tenant) {
  return requested.every((call) => call.workspaceId === tenant.id);
}

describe('poll isolation', () => {
  it('polls each source through its own workspace policy, and polls nothing for a suspended workspace', async () => {
    const deps = processors();
    serve(
      deps,
      'poll-source',
      processPoll(deps, () => Promise.resolve(null)),
    );
    const sources = await Promise.all(
      [tenants.a, tenants.b].map(async (tenant) => {
        const owner = await project(tenant);
        const [source] = await db
          .insert(schema.sources)
          .values({
            projectId: owner.id,
            type: 'rss',
            config: {
              url: `http://127.0.0.1:${String(tenant.port)}/feed-${owner.id}`,
            },
            pollIntervalMinutes: 30,
          })
          .returning({ id: schema.sources.id });
        if (source === undefined) throw new Error('no source');
        return { tenant, owner, sourceId: source.id };
      }),
    );
    const queue = deps.queues['poll-source'];
    for (const { sourceId } of sources) {
      await queue.add('poll', { sourceId }, { jobId: `poll-${sourceId}` });
      await settled(queue, `poll-${sourceId}`);
    }
    for (const { tenant, owner } of sources)
      expect(
        tenant.requests.filter((request) => request.path.includes(owner.id)),
      ).toHaveLength(1);
    const [own, theirs] = sources;
    if (own === undefined || theirs === undefined) throw new Error('setup');
    expect(
      tenants.a.requests.some((request) =>
        request.path.includes(theirs.owner.id),
      ),
    ).toBe(false);

    await suspend(tenants.b);
    for (const tenant of Object.values(tenants)) tenant.requests.length = 0;
    requested.length = 0;
    const jobId = `poll-again-${theirs.sourceId}`;
    await queue.add('poll', { sourceId: theirs.sourceId }, { jobId });
    const job = await settled(queue, jobId);
    expect(job?.returnvalue).toEqual({ status: 'skipped' });
    expect(tenants.b.requests).toEqual([]);
    expect(requested).toEqual([]);
    const runs = await db
      .select()
      .from(schema.runs)
      .where(eq(schema.runs.sourceId, theirs.sourceId));
    expect(runs).toHaveLength(1);
  });
});

describe('classify isolation', () => {
  it('classifies with the batch project workspace model, ignores a foreign row in the payload, and spends nothing for a suspended workspace', async () => {
    const deps = processors();
    serve(deps, 'classify', processClassify(deps));
    const queue = deps.queues.classify;
    const own = await project(tenants.a);
    const theirs = await project(tenants.b);
    const batchId = randomUUID();
    const [mine] = await mentions(own.id, 1, {
      text: `classify marker ${own.id}`,
      classifyBatchId: batchId,
      classifyQueuedAt: new Date(),
    });
    const [foreign] = await mentions(theirs.id, 1, {
      text: `classify marker ${theirs.id}`,
      classifyBatchId: batchId,
      classifyQueuedAt: new Date(),
    });
    if (mine === undefined || foreign === undefined) throw new Error('setup');
    await queue.add(
      'classify',
      { projectId: own.id, mentionIds: [mine, foreign] },
      { jobId: batchId },
    );
    await settled(queue, batchId);
    const calls = llmCalls(tenants.a, own.id);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => call.body.includes(tenants.a.model))).toBe(
      true,
    );
    expect(llmCalls(tenants.a, theirs.id)).toEqual([]);
    expect(tenants.b.requests).toEqual([]);
    expect(onlyFrom(tenants.a)).toBe(true);
    const [untouched] = await db
      .select()
      .from(schema.mentions)
      .where(eq(schema.mentions.id, foreign));
    expect(untouched).toMatchObject({ classifiedAt: null, label: null });
    expect(await spentBy(own.id)).toBeGreaterThan(0);
    expect(await spentBy(theirs.id)).toBe(0);

    const activeBatch = randomUUID();
    const theirsActive = await mentions(theirs.id, 1, {
      text: `classify marker active ${theirs.id}`,
      classifyBatchId: activeBatch,
      classifyQueuedAt: new Date(),
    });
    const ownSpend = await spentBy(own.id);
    await queue.add(
      'classify',
      { projectId: theirs.id, mentionIds: theirsActive },
      { jobId: activeBatch },
    );
    await settled(queue, activeBatch);
    const theirCalls = llmCalls(tenants.b, theirs.id);
    expect(theirCalls.length).toBeGreaterThan(0);
    expect(
      theirCalls.every((call) => call.body.includes(tenants.b.model)),
    ).toBe(true);
    expect(llmCalls(tenants.a, theirs.id)).toEqual([]);
    expect(await spentBy(theirs.id)).toBeGreaterThan(0);
    expect(await spentBy(own.id)).toBe(ownSpend);

    await suspend(tenants.b);
    for (const tenant of Object.values(tenants)) tenant.requests.length = 0;
    requested.length = 0;
    const later = await project(tenants.b);
    const progressing = randomUUID();
    const moving = await mentions(own.id, 1, {
      text: `classify marker later ${own.id}`,
      classifyBatchId: progressing,
      classifyQueuedAt: new Date(),
    });
    await queue.add(
      'classify',
      { projectId: own.id, mentionIds: moving },
      { jobId: progressing },
    );
    const suspendedBatch = randomUUID();
    const held = await mentions(later.id, 1, {
      classifyBatchId: suspendedBatch,
      classifyQueuedAt: new Date(),
    });
    await queue.add(
      'classify',
      { projectId: later.id, mentionIds: held },
      { jobId: suspendedBatch },
    );
    const job = await settled(queue, suspendedBatch);
    await settled(queue, progressing);
    expect(job?.returnvalue).toEqual({ status: 'skipped' });
    expect(tenants.b.requests).toEqual([]);
    expect(onlyFrom(tenants.a)).toBe(true);
    expect(llmCalls(tenants.a, own.id).length).toBeGreaterThan(0);
    expect(await spentBy(later.id)).toBe(0);
    const rows = await db
      .select()
      .from(schema.mentions)
      .where(inArray(schema.mentions.id, held));
    expect(rows).toMatchObject([
      { classifiedAt: null, label: null, classifyBatchId: null },
    ]);
  });

  it('defers a workspace with no classifier without a request, keeps its rows until the bound, while another workspace classifies', async () => {
    const deps = processors();
    serve(deps, 'classify', processClassify(deps));
    const queue = deps.queues.classify;
    const quiet = await project(tenants.quiet);
    const busy = await project(tenants.a);
    const waiting = randomUUID();
    const expiring = randomUUID();
    const progressing = randomUUID();
    const [kept] = await mentions(quiet.id, 1, {
      classifyBatchId: waiting,
      classifyQueuedAt: new Date(),
    });
    const [released] = await mentions(quiet.id, 1, {
      classifyBatchId: expiring,
      classifyQueuedAt: new Date(),
    });
    const [working] = await mentions(busy.id, 1, {
      text: `classify marker ${busy.id}`,
      classifyBatchId: progressing,
      classifyQueuedAt: new Date(),
    });
    if (kept === undefined || released === undefined || working === undefined)
      throw new Error('setup');
    await queue.add(
      'classify',
      { projectId: quiet.id, mentionIds: [kept] },
      { jobId: waiting },
    );
    await queue.add(
      'classify',
      { projectId: quiet.id, mentionIds: [released], deferrals: MAX_DEFERRALS },
      { jobId: expiring },
    );
    await queue.add(
      'classify',
      { projectId: busy.id, mentionIds: [working] },
      { jobId: progressing },
    );
    const deferred = await settled(queue, waiting);
    const expired = await settled(queue, expiring);
    await settled(queue, progressing);
    expect(await queue.getJobState(waiting)).toBe('delayed');
    expect(deferred?.data).toMatchObject({ deferrals: 1 });
    expect(expired?.returnvalue).toEqual({ status: 'expired' });
    expect(tenants.quiet.requests).toEqual([]);
    expect(
      requested.filter((call) => call.workspaceId === tenants.quiet.id),
    ).toEqual([]);
    expect(await spentBy(quiet.id)).toBe(0);
    const rows = await db
      .select({
        id: schema.mentions.id,
        batch: schema.mentions.classifyBatchId,
      })
      .from(schema.mentions)
      .where(inArray(schema.mentions.id, [kept, released]));
    expect(rows.find((row) => row.id === kept)?.batch).toBe(waiting);
    expect(rows.find((row) => row.id === released)?.batch).toBeNull();
    expect(llmCalls(tenants.a, busy.id).length).toBeGreaterThan(0);
  });
});

describe('alerts isolation', () => {
  it('signs each alert with its own workspace route secret, and sends nothing for a suspended workspace', async () => {
    const deps = processors();
    serve(deps, 'alerts', processAlerts(deps));
    const queue = deps.queues.alerts;
    const batches = await Promise.all(
      [tenants.a, tenants.b].map(async (tenant) => {
        const owner = await project(tenant);
        await db.transaction((tx) =>
          addRoute(tx, KEY, {
            projectId: owner.id,
            match: {},
            output: webhook(tenant),
          }),
        );
        const batchId = randomUUID();
        const ids = await mentions(owner.id, 1, {
          text: `alert marker ${owner.id}`,
          label: 'complaint',
          parentLabel: 'complaint',
          sentiment: 'negative',
          relevance: 90,
          classifiedAt: new Date(Date.now() + MS_PER_HOUR),
          alertsBatchId: batchId,
          alertsQueuedAt: new Date(),
        });
        return { tenant, owner, batchId, ids };
      }),
    );
    for (const { owner, batchId, ids } of batches) {
      await queue.add(
        'alerts',
        { projectId: owner.id, mentionIds: ids },
        { jobId: batchId },
      );
      await settled(queue, batchId);
    }
    for (const { tenant, owner } of batches) {
      const sent = hooks(tenant, owner.id);
      expect(sent).toHaveLength(1);
      const [request] = sent;
      if (request === undefined) throw new Error('no alert');
      expect(signedBy(request, tenant)).toBe(true);
    }
    const [own, theirs] = batches;
    if (own === undefined || theirs === undefined) throw new Error('setup');
    const [ownRequest] = hooks(tenants.a, own.owner.id);
    if (ownRequest === undefined) throw new Error('no alert');
    expect(signedBy(ownRequest, tenants.b)).toBe(false);

    await suspend(tenants.b);
    tenants.b.requests.length = 0;
    requested.length = 0;
    const suspendedBatch = randomUUID();
    const held = await mentions(theirs.owner.id, 1, {
      label: 'complaint',
      parentLabel: 'complaint',
      relevance: 90,
      classifiedAt: new Date(Date.now() + MS_PER_HOUR),
      alertsBatchId: suspendedBatch,
      alertsQueuedAt: new Date(),
    });
    await queue.add(
      'alerts',
      { projectId: theirs.owner.id, mentionIds: held },
      { jobId: suspendedBatch },
    );
    const job = await settled(queue, suspendedBatch);
    expect(job?.returnvalue).toEqual({ status: 'skipped' });
    expect(tenants.b.requests).toEqual([]);
    expect(requested).toEqual([]);
    const deliveries = await db
      .select()
      .from(schema.deliveries)
      .where(inArray(schema.deliveries.mentionId, held));
    expect(deliveries).toEqual([]);
  });
});

describe('project job isolation', { timeout: PROJECT_JOB_TEST_MS }, () => {
  async function scheduled(
    queue: QueueName,
    process: (deps: ProcessorDeps) => JobProcessor,
    control: string,
  ) {
    const deps = processors();
    serve(deps, queue, process(deps));
    const passes = await controlPasses();
    for (let pass = 0; pass < passes; pass += 1) {
      const jobId = `control-${randomUUID()}`;
      await deps.queues[queue].add(control, {}, { jobId });
      await settled(deps.queues[queue], jobId);
      await drained(deps.queues[queue]);
    }
  }

  async function seeded(tenant: Tenant) {
    const owner = await project(tenant);
    await db
      .insert(schema.sources)
      .values({ projectId: owner.id, type: 'hn', enabled: true });
    const yesterday = new Date(
      new Date(new Date().toISOString().slice(0, 10)).getTime() -
        2 * MS_PER_HOUR,
    );
    await mentions(owner.id, 1, {
      text: `brief marker ${owner.id}`,
      label: 'complaint',
      parentLabel: 'complaint',
      sentiment: 'negative',
      relevance: 90,
      classifiedAt: yesterday,
      createdAt: yesterday,
      foundAt: yesterday,
    });
    await db.transaction((tx) =>
      addRoute(tx, KEY, {
        projectId: owner.id,
        match: {},
        output: webhook(tenant),
        briefs: true,
      }),
    );
    return owner;
  }

  it.each([
    ['briefs', processBriefs, BRIEFS_JOB],
    ['spikes', processSpikes, SPIKE_CHECK_JOB],
    ['suggestions', processSuggestions, SUGGEST_DISPATCH_JOB],
  ] satisfies [QueueName, (deps: ProcessorDeps) => JobProcessor, string][])(
    'runs no %s job that was queued before its workspace was suspended',
    async (queue, process, control) => {
      const owner = await seeded(tenants.b);
      await mentions(owner.id, tenants.b.spikePosts, {
        text: `spike marker ${owner.id}`,
        createdAt: new Date(Date.now() - 60_000),
      });
      const deps = processors();
      const plan = process(deps);
      const passes = await controlPasses();
      for (let pass = 0; pass < passes; pass += 1) {
        const added = await deps.queues[queue].add(control, {});
        await plan(added, undefined);
      }
      const queued = await deps.queues[queue].getJobs([
        'waiting',
        'prioritized',
      ]);
      const mine = queued.filter(
        (job) =>
          projectJobSchema.safeParse(job.data).data?.projectId === owner.id,
      );
      expect(mine.length).toBeGreaterThan(0);
      await suspend(tenants.b);
      tenants.b.requests.length = 0;
      requested.length = 0;
      serve(deps, queue, plan);
      await Promise.all(
        mine.map((job) => settled(deps.queues[queue], String(job.id))),
      );
      expect(tenants.b.requests).toEqual([]);
      expect(
        requested.filter((call) => call.workspaceId === tenants.b.id),
      ).toEqual([]);
      expect(await spentBy(owner.id)).toBe(0);
    },
  );

  it('builds and delivers each brief with its own workspace model and route, and nothing for a suspended workspace', async () => {
    const own = await seeded(tenants.a);
    const theirs = await seeded(tenants.b);
    await scheduled('briefs', processBriefs, BRIEFS_JOB);
    for (const { tenant, owner } of [
      { tenant: tenants.a, owner: own },
      { tenant: tenants.b, owner: theirs },
    ]) {
      const drafts = llmCalls(tenant, owner.id);
      expect(drafts.length).toBeGreaterThan(0);
      expect(drafts.every((call) => call.body.includes(tenant.model))).toBe(
        true,
      );
      const delivered = hooks(tenant, owner.name);
      expect(delivered).toHaveLength(1);
      const [request] = delivered;
      if (request === undefined) throw new Error('no brief');
      expect(signedBy(request, tenant)).toBe(true);
    }
    expect(llmCalls(tenants.a, theirs.id)).toEqual([]);
    expect(hooks(tenants.a, theirs.name)).toEqual([]);

    const later = await seeded(tenants.b);
    const active = await seeded(tenants.a);
    await suspend(tenants.b);
    tenants.b.requests.length = 0;
    requested.length = 0;
    await scheduled('briefs', processBriefs, BRIEFS_JOB);
    expect(tenants.b.requests).toEqual([]);
    expect(onlyFrom(tenants.a)).toBe(true);
    expect(hooks(tenants.a, active.name)).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.briefs)
        .where(eq(schema.briefs.projectId, later.id)),
    ).toEqual([]);
    expect(await spentBy(later.id)).toBe(0);
  });

  async function planned(owners: string[]) {
    const deps = processors();
    const plan = processBriefs(deps);
    const passes = await controlPasses();
    for (let pass = 0; pass < passes; pass += 1)
      await plan(await deps.queues.briefs.add(BRIEFS_JOB, {}), undefined);
    const jobs = (
      await deps.queues.briefs.getJobs(['waiting', 'prioritized'])
    ).filter((job) =>
      owners.includes(
        projectJobSchema.safeParse(job.data).data?.projectId ?? '',
      ),
    );
    return { deps, plan, jobs };
  }

  async function storedBriefs(projectId: string) {
    return db
      .select()
      .from(schema.briefs)
      .where(eq(schema.briefs.projectId, projectId));
  }

  async function undelivered(tenantsToBuild: Tenant[]) {
    const owners = await Promise.all(tenantsToBuild.map(seeded));
    for (const tenant of tenantsToBuild) tenant.hookStatus = HOOK_UNAVAILABLE;
    await scheduled('briefs', processBriefs, BRIEFS_JOB);
    for (const tenant of tenantsToBuild) tenant.hookStatus = HOOK_OK;
    for (const owner of owners) {
      const [brief] = await storedBriefs(owner.id);
      expect(brief?.sentTo).toEqual([]);
      expect(brief?.destinations.length).toBeGreaterThan(0);
    }
    for (const tenant of Object.values(tenants)) tenant.requests.length = 0;
    requested.length = 0;
    return owners;
  }

  it('delivers stored briefs through standalone delivery jobs on each workspace route, and none for a suspended workspace', async () => {
    const [own, theirs] = await undelivered([tenants.a, tenants.b]);
    if (own === undefined || theirs === undefined) throw new Error('setup');
    const spent = [await spentBy(own.id), await spentBy(theirs.id)];
    const first = await planned([own.id, theirs.id]);
    expect(first.jobs.map((job) => job.name)).toEqual([
      BRIEF_DELIVER_JOB,
      BRIEF_DELIVER_JOB,
    ]);
    serve(first.deps, 'briefs', first.plan);
    await Promise.all(
      first.jobs.map((job) =>
        settled(first.deps.queues.briefs, String(job.id)),
      ),
    );
    for (const { tenant, owner } of [
      { tenant: tenants.a, owner: own },
      { tenant: tenants.b, owner: theirs },
    ]) {
      const [request] = hooks(tenant, owner.name);
      if (request === undefined) throw new Error('no delivery');
      expect(signedBy(request, tenant)).toBe(true);
      expect(llmCalls(tenant, owner.id)).toEqual([]);
      const [brief] = await storedBriefs(owner.id);
      expect(brief?.sentTo).toEqual(brief?.destinations);
    }
    expect([await spentBy(own.id), await spentBy(theirs.id)]).toEqual(spent);

    const [moving, frozen] = await undelivered([tenants.a, tenants.b]);
    if (moving === undefined || frozen === undefined) throw new Error('setup');
    const [before] = await storedBriefs(frozen.id);
    const frozenSpend = await spentBy(frozen.id);
    const second = await planned([moving.id, frozen.id]);
    expect(second.jobs.map((job) => job.name)).toEqual([
      BRIEF_DELIVER_JOB,
      BRIEF_DELIVER_JOB,
    ]);
    await suspend(tenants.b);
    serve(second.deps, 'briefs', second.plan);
    await Promise.all(
      second.jobs.map((job) =>
        settled(second.deps.queues.briefs, String(job.id)),
      ),
    );
    expect(hooks(tenants.a, moving.name)).toHaveLength(1);
    expect(tenants.b.requests).toEqual([]);
    expect(
      requested.filter((call) => call.workspaceId === tenants.b.id),
    ).toEqual([]);
    expect(await storedBriefs(frozen.id)).toEqual([before]);
    expect(await spentBy(frozen.id)).toBe(frozenSpend);
  });

  it('checks spikes with each workspace thresholds and route, and nothing for a suspended workspace', async () => {
    const burst = (ownerId: string, count: number) =>
      mentions(ownerId, count, {
        text: `spike marker ${ownerId}`,
        createdAt: new Date(Date.now() - 60_000),
        label: 'complaint',
        parentLabel: 'complaint',
        relevance: 80,
        classifiedAt: new Date(),
      });
    const owners = await Promise.all(
      [tenants.a, tenants.b].map(async (tenant) => {
        const owner = await project(tenant);
        await burst(owner.id, SPIKE_POSTS);
        await db.transaction((tx) =>
          addRoute(tx, KEY, {
            projectId: owner.id,
            match: {},
            output: webhook(tenant),
          }),
        );
        return { tenant, owner };
      }),
    );
    const [own, theirs] = owners;
    if (own === undefined || theirs === undefined) throw new Error('setup');
    const spikesOf = (projectId: string) =>
      db
        .select()
        .from(schema.spikes)
        .where(eq(schema.spikes.projectId, projectId));
    await scheduled('spikes', processSpikes, SPIKE_CHECK_JOB);
    const [alert] = hooks(tenants.a, own.owner.name);
    if (alert === undefined) throw new Error('no spike alert');
    expect(signedBy(alert, tenants.a)).toBe(true);
    expect(hooks(tenants.b, theirs.owner.name)).toEqual([]);
    expect(await spikesOf(theirs.owner.id)).toEqual([]);

    await burst(theirs.owner.id, tenants.b.spikePosts - SPIKE_POSTS);
    await suspend(tenants.b);
    for (const tenant of Object.values(tenants)) tenant.requests.length = 0;
    requested.length = 0;
    await scheduled('spikes', processSpikes, SPIKE_CHECK_JOB);
    expect(tenants.b.requests).toEqual([]);
    expect(
      requested.filter((call) => call.workspaceId === tenants.b.id),
    ).toEqual([]);
    expect(await spikesOf(theirs.owner.id)).toEqual([]);

    await db
      .update(schema.workspaces)
      .set({ status: 'active' })
      .where(eq(schema.workspaces.id, tenants.b.id));
    await scheduled('spikes', processSpikes, SPIKE_CHECK_JOB);
    const [resumed] = hooks(tenants.b, theirs.owner.name);
    if (resumed === undefined) throw new Error('no spike alert');
    expect(signedBy(resumed, tenants.b)).toBe(true);
    expect(signedBy(resumed, tenants.a)).toBe(false);
  });

  it('discovers keywords with each workspace model and spend, and leaves a suspended workspace project untouched', async () => {
    const relevant = async (owner: { id: string }) =>
      mentions(owner.id, 1, {
        text: `suggest marker ${owner.id}`,
        label: 'complaint',
        parentLabel: 'complaint',
        relevance: 90,
        classifiedAt: new Date(),
      });
    const own = await project(tenants.a);
    const theirs = await project(tenants.b);
    await relevant(own);
    await relevant(theirs);
    await scheduled('suggestions', processSuggestions, SUGGEST_DISPATCH_JOB);
    for (const { tenant, owner } of [
      { tenant: tenants.a, owner: own },
      { tenant: tenants.b, owner: theirs },
    ]) {
      const calls = llmCalls(tenant, owner.id);
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.every((call) => call.body.includes(tenant.model))).toBe(
        true,
      );
      expect(await spentBy(owner.id)).toBeGreaterThan(0);
    }
    expect(llmCalls(tenants.a, theirs.id)).toEqual([]);
    expect(llmCalls(tenants.b, own.id)).toEqual([]);

    const later = await project(tenants.b);
    const fresh = await project(tenants.a);
    await relevant(later);
    await relevant(fresh);
    await suspend(tenants.b);
    for (const tenant of Object.values(tenants)) tenant.requests.length = 0;
    requested.length = 0;
    await scheduled('suggestions', processSuggestions, SUGGEST_DISPATCH_JOB);
    expect(llmCalls(tenants.a, fresh.id).length).toBeGreaterThan(0);
    expect(tenants.b.requests).toEqual([]);
    expect(onlyFrom(tenants.a)).toBe(true);
    const [untouched] = await db
      .select({ suggestedAt: schema.projects.suggestedAt })
      .from(schema.projects)
      .where(eq(schema.projects.id, later.id));
    expect(untouched?.suggestedAt).toBeNull();
    expect(await spentBy(later.id)).toBe(0);
  });
});

describe('cross-workspace batch references', () => {
  const families = [
    {
      family: 'classify' as const,
      process: processClassify,
      stamp: (batchId: string) => ({
        classifyBatchId: batchId,
        classifyQueuedAt: new Date(),
      }),
      batchOf: (row: typeof schema.mentions.$inferSelect) =>
        row.classifyBatchId,
    },
    {
      family: 'alerts' as const,
      process: processAlerts,
      stamp: (batchId: string) => ({
        label: 'complaint',
        parentLabel: 'complaint' as const,
        sentiment: 'negative' as const,
        relevance: 90,
        classifiedAt: new Date(Date.now() + MS_PER_HOUR),
        alertsBatchId: batchId,
        alertsQueuedAt: new Date(),
      }),
      batchOf: (row: typeof schema.mentions.$inferSelect) => row.alertsBatchId,
    },
  ];

  async function mentionRow(id: string) {
    const [row] = await db
      .select()
      .from(schema.mentions)
      .where(eq(schema.mentions.id, id));
    if (row === undefined) throw new Error('missing mention');
    return row;
  }

  it.each(families)(
    "answers a $family job naming B's queued batch and mention under A's project like an absent mention, and leaves B's batch to run",
    async ({ family, process, stamp, batchOf }) => {
      const deps = processors();
      serve(deps, family, process(deps));
      const queue = deps.queues[family];
      const own = await project(tenants.a);
      const theirs = await project(tenants.b);
      await db.transaction((tx) =>
        addRoute(tx, KEY, {
          projectId: theirs.id,
          match: {},
          output: webhook(tenants.b),
        }),
      );
      const theirBatch = randomUUID();
      const [foreign] = await mentions(theirs.id, 1, {
        text: `cross marker ${theirs.id}`,
        ...stamp(theirBatch),
      });
      if (foreign === undefined) throw new Error('setup');
      const before = await mentionRow(foreign);

      await queue.add(
        family,
        { projectId: own.id, mentionIds: [foreign] },
        { jobId: theirBatch },
      );
      const forged = await settled(queue, theirBatch);
      const absentBatch = randomUUID();
      await queue.add(
        family,
        { projectId: own.id, mentionIds: [randomUUID()] },
        { jobId: absentBatch },
      );
      const absent = await settled(queue, absentBatch);
      expect(forged?.returnvalue).toEqual({ status: 'stale' });
      expect(absent?.returnvalue).toEqual(forged?.returnvalue);
      expect(tenants.b.requests).toEqual([]);
      expect(llmCalls(tenants.a, theirs.id)).toEqual([]);
      expect(await mentionRow(foreign)).toEqual(before);
      expect(await spentBy(theirs.id)).toBe(0);

      await forged?.remove();
      await queue.add(
        family,
        { projectId: theirs.id, mentionIds: [foreign] },
        { jobId: theirBatch },
      );
      await settled(queue, theirBatch);
      const after = await mentionRow(foreign);
      expect(batchOf(after)).toBe(theirBatch);
      expect(
        family === 'classify'
          ? llmCalls(tenants.b, theirs.id).every((call) =>
              call.body.includes(tenants.b.model),
            ) && llmCalls(tenants.b, theirs.id).length > 0
          : hooks(tenants.b, theirs.id).length === 1,
      ).toBe(true);
      expect(requested.every((call) => call.workspaceId === tenants.b.id)).toBe(
        true,
      );
    },
  );

  it.each(
    families.flatMap((entry) => [
      { ...entry, refusal: 'missing' as const },
      { ...entry, refusal: 'suspended' as const },
    ]),
  )(
    "keeps B's queued $family batch untouched when a $refusal project's job names it, and B's own batch still runs",
    async ({ family, process, stamp, refusal }) => {
      const deps = processors();
      serve(deps, family, process(deps));
      const queue = deps.queues[family];
      const theirs = await project(tenants.b);
      await db.transaction((tx) =>
        addRoute(tx, KEY, {
          projectId: theirs.id,
          match: {},
          output: webhook(tenants.b),
        }),
      );
      const theirBatch = randomUUID();
      const [foreign] = await mentions(theirs.id, 1, {
        text: `refused marker ${theirs.id}`,
        ...stamp(theirBatch),
      });
      if (foreign === undefined) throw new Error('setup');
      const before = await mentionRow(foreign);
      const refused =
        refusal === 'missing' ? randomUUID() : (await project(tenants.a)).id;
      if (refusal === 'suspended') await suspend(tenants.a);
      try {
        await queue.add(
          family,
          { projectId: refused, mentionIds: [foreign] },
          { jobId: theirBatch },
        );
        const job = await settled(queue, theirBatch);
        expect(job?.returnvalue).toEqual({ status: 'skipped' });
        await job?.remove();
      } finally {
        await db
          .update(schema.workspaces)
          .set({ status: 'active' })
          .where(eq(schema.workspaces.id, tenants.a.id));
      }
      expect(await mentionRow(foreign)).toEqual(before);
      expect(tenants.b.requests).toEqual([]);
      expect(requested).toEqual([]);
      expect(await spentBy(theirs.id)).toBe(0);
      expect(
        await db
          .select()
          .from(schema.deliveries)
          .where(eq(schema.deliveries.mentionId, foreign)),
      ).toEqual([]);

      await queue.add(
        family,
        { projectId: theirs.id, mentionIds: [foreign] },
        { jobId: theirBatch },
      );
      await settled(queue, theirBatch);
      if (family === 'classify') {
        const calls = llmCalls(tenants.b, theirs.id);
        expect(calls.length).toBeGreaterThan(0);
        expect(calls.every((call) => call.body.includes(tenants.b.model))).toBe(
          true,
        );
      } else expect(hooks(tenants.b, theirs.id)).toHaveLength(1);
      expect(requested.every((call) => call.workspaceId === tenants.b.id)).toBe(
        true,
      );
    },
  );

  it("refuses A's queued poll and classify work once A's settings become unreadable, keeps A's ciphertext, and still runs B", async () => {
    const deps = processors();
    const work = await Promise.all(
      [tenants.a, tenants.b].map(async (tenant) => {
        const owner = await project(tenant);
        const [source] = await db
          .insert(schema.sources)
          .values({
            projectId: owner.id,
            type: 'rss',
            config: {
              url: `http://127.0.0.1:${String(tenant.port)}/feed-${owner.id}`,
            },
            pollIntervalMinutes: 30,
          })
          .returning();
        if (source === undefined) throw new Error('no source');
        const batchId = randomUUID();
        const [mention] = await mentions(owner.id, 1, {
          text: `unreadable marker ${owner.id}`,
          classifyBatchId: batchId,
          classifyQueuedAt: new Date(),
        });
        if (mention === undefined) throw new Error('setup');
        await deps.queues['poll-source'].add(
          'poll',
          { sourceId: source.id },
          { jobId: `poll-${source.id}` },
        );
        await deps.queues.classify.add(
          'classify',
          { projectId: owner.id, mentionIds: [mention] },
          { jobId: batchId },
        );
        return { tenant, owner, source, batchId, mention };
      }),
    );
    const [own, theirs] = work;
    if (own === undefined || theirs === undefined) throw new Error('setup');
    const [stored] = await db
      .select()
      .from(schema.workspaceSettings)
      .where(eq(schema.workspaceSettings.workspaceId, tenants.a.id));
    if (stored === undefined) throw new Error('no settings');
    const middle = Math.floor(stored.value.length / 2);
    const corrupt = `${stored.value.slice(0, middle)}${stored.value[middle] === 'A' ? 'B' : 'A'}${stored.value.slice(middle + 1)}`;
    await db
      .update(schema.workspaceSettings)
      .set({ value: corrupt })
      .where(eq(schema.workspaceSettings.workspaceId, tenants.a.id));
    try {
      serve(
        deps,
        'poll-source',
        processPoll(deps, () => Promise.resolve(null)),
      );
      serve(deps, 'classify', processClassify(deps));
      for (const { source, batchId } of work) {
        await settled(deps.queues['poll-source'], `poll-${source.id}`);
        await settled(deps.queues.classify, batchId);
      }

      const ownPoll = await deps.queues['poll-source'].getJob(
        `poll-${own.source.id}`,
      );
      expect(ownPoll?.returnvalue).toEqual({ status: 'paused' });
      expect(await deps.queues.classify.getJobState(own.batchId)).toBe(
        'delayed',
      );
      expect(tenants.a.requests).toEqual([]);
      expect(
        requested.filter((call) => call.workspaceId === tenants.a.id),
      ).toEqual([]);
      expect(await spentBy(own.owner.id)).toBe(0);
      const [ownSource] = await db
        .select()
        .from(schema.sources)
        .where(eq(schema.sources.id, own.source.id));
      expect(ownSource).toEqual(own.source);
      expect(
        await db
          .select()
          .from(schema.runs)
          .where(eq(schema.runs.sourceId, own.source.id)),
      ).toEqual([]);
      const [ownMention] = await db
        .select()
        .from(schema.mentions)
        .where(eq(schema.mentions.id, own.mention));
      expect(ownMention).toMatchObject({
        classifyBatchId: own.batchId,
        classifiedAt: null,
      });
      const [kept] = await db
        .select()
        .from(schema.workspaceSettings)
        .where(eq(schema.workspaceSettings.workspaceId, tenants.a.id));
      expect(kept).toEqual({ ...stored, value: corrupt });

      expect(
        tenants.b.requests.filter((request) =>
          request.path.includes(theirs.owner.id),
        ),
      ).toHaveLength(1);
      expect(
        await db
          .select()
          .from(schema.runs)
          .where(eq(schema.runs.sourceId, theirs.source.id)),
      ).toHaveLength(1);
      const theirCalls = llmCalls(tenants.b, theirs.owner.id);
      expect(theirCalls.length).toBeGreaterThan(0);
      expect(
        theirCalls.every((call) => call.body.includes(tenants.b.model)),
      ).toBe(true);
      expect(await spentBy(theirs.owner.id)).toBeGreaterThan(0);
    } finally {
      await db
        .update(schema.workspaceSettings)
        .set({ value: stored.value })
        .where(eq(schema.workspaceSettings.workspaceId, tenants.a.id));
    }
  });
});

describe('workspace lease keys from the real lease factory', () => {
  it("fills one workspace's lease without taking another's, and releasing it leaves the other's", async () => {
    const deps = processors();
    const job = await deps.queues.classify.add('lease-probe', {});
    const requests = await Promise.all(
      [tenants.a, tenants.b].map(async (tenant) => {
        const admission = await deps.registry.forWorkspace(tenant.id);
        if (admission.kind !== 'run') throw new Error('not running');
        return deps.lease('classify', admission.runtime, 1, job, undefined)
          .request;
      }),
    );
    const [alpha, bravo] = requests;
    if (alpha === undefined || bravo === undefined) throw new Error('setup');
    const held: WorkspaceLease[] = [];
    const acquire = async (request: LeaseRequest) => {
      const lease = await acquireWorkspaceLease(redis, request);
      if (lease !== null) held.push(lease);
      return lease;
    };
    try {
      const own = await acquire(alpha);
      expect(own).not.toBeNull();
      expect(await acquire(alpha)).toBeNull();
      expect(await acquire(bravo)).not.toBeNull();
      await own?.release();
      expect(await acquire(bravo)).toBeNull();
    } finally {
      await Promise.all(held.map((lease) => lease.release()));
    }
  });
});
