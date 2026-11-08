import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createLogger,
  encryptSecret,
  runMigrations,
  schema,
  type Db,
  type RouteMatch,
  type TestDatabase,
  lockRoute,
} from '@openlisten/core';
import {
  createTestDatabase,
  testConfig,
  testEnv,
} from '@openlisten/core/testing';
import {
  connectedLinearTransport,
  refreshLinearGrant,
  addRoute as addStoredRoute,
  OutputRejectedError,
  createManualLinearIssue,
  sendBriefEmail,
  sendBrief,
  sendDigest,
  sendSpikeAlert,
  type AlertMention,
  type OutputConfig,
  type OutputOptions,
  WebhookGoneError,
} from '@openlisten/outputs';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { alertsJob as runAlerts } from '../src/alerts/alertsJob.ts';
import type { AlertsDeps, OutputClient } from '../src/types.ts';

const { mockWorkspaceFetch } = vi.hoisted(() => ({
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
}));

vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation(actual.workspaceFetch);
  return { ...actual, workspaceFetch: mockWorkspaceFetch };
});

const key = randomBytes(32).toString('base64');
const { config } = testConfig({}, { ...testEnv(), ENCRYPTION_KEY: key });
let testDb: TestDatabase;
let db: Db;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

afterEach(async () => {
  await db
    .update(schema.projects)
    .set({ draft: false })
    .where(eq(schema.projects.draft, true));
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

const slack: OutputConfig = {
  kind: 'slack',
  webhookUrl: 'https://hooks.slack.com/services/fake',
};
const linear: OutputConfig = {
  kind: 'linear',
  apiKey: 'fake-linear-key',
  teamId: 'team-1',
};

interface Sent {
  kind: string;
  mentionIds: string[];
}

function fakeOutputs(fail?: (kind: string) => Error | undefined) {
  const sent: Sent[] = [];
  const outputs: OutputClient = {
    sendDigest: (output, digest) => {
      const error = fail?.(output.kind);
      if (error !== undefined) return Promise.reject(error);
      sent.push({
        kind: output.kind,
        mentionIds: digest.mentions.map((mention) => mention.id),
      });
      return Promise.resolve();
    },
    createLinearIssue: (access, request) => {
      const error = fail?.('linear');
      if (error !== undefined) return Promise.reject(error);
      sent.push({ kind: 'linear', mentionIds: [request.mention.id] });
      return Promise.resolve({
        created: true,
        issueUrl: `https://linear.app/issue/${request.mention.id}`,
      });
    },
    sendSpikeAlert: () => Promise.reject(new Error('unexpected spike alert')),
    sendBrief: () => Promise.reject(new Error('unexpected brief')),
    sendBriefEmail: () => Promise.reject(new Error('unexpected brief')),
    connectedLinearTransport,
    refreshLinearGrant,
  };
  return { outputs, sent };
}

async function setup() {
  const [project] = await db
    .insert(schema.projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'payments app',
    })
    .returning();
  if (!project) throw new Error('no project');
  const insert = async (
    values: Partial<AlertMention> & {
      duplicateOf?: string;
      alertsBatchId?: string;
      alertsQueuedAt?: Date;
      classifiedAt?: Date;
    },
  ) => {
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
        label: 'complaint',
        parentLabel: 'complaint',
        sentiment: 'negative',
        relevance: 75,
        classifiedAt: new Date(Date.now() + CLASSIFIED_AFTER_ROUTES_MS),
        ...values,
      })
      .returning({ id: schema.mentions.id });
    if (!row) throw new Error('no mention');
    return row.id;
  };
  const addRoute = (match: RouteMatch, output: OutputConfig) =>
    db.transaction((tx) =>
      addStoredRoute(tx, key, {
        projectId: project.id,
        match,
        output,
      }),
    );
  return { project, insert, addRoute };
}

const BATCH_ID = '00000000-0000-4000-8000-0000000000b1';
const CLASSIFIED_AFTER_ROUTES_MS = 3_600_000;
const JOB_BUDGET_MS = 60_000;
const SLOW_SEND_MS = 25_000;
const SENDS_WITHIN_BUDGET = 3;
const SLOW_ROUTES = 5;

function slowClock() {
  const start = Date.now();
  let spent = 0;
  return {
    now: () => new Date(start + spent),
    spend: (ms: number) => {
      spent += ms;
    },
  };
}

async function alertsJob(
  alertDeps: AlertsDeps,
  batchId: string,
  job: { projectId: string; mentionIds: string[] },
  final = true,
) {
  await db
    .update(schema.mentions)
    .set({ alertsBatchId: batchId })
    .where(
      and(
        inArray(schema.mentions.id, job.mentionIds),
        isNull(schema.mentions.alertsBatchId),
        isNull(schema.mentions.alertsSettledAt),
      ),
    );
  const outcome = await runAlerts(alertDeps, batchId, job, {
    token: randomUUID(),
    final,
  });
  return 'status' in outcome ? { sent: 0, failed: 0, stopped: false } : outcome;
}

function deps(outputs: OutputClient, overrides: Partial<AlertsDeps> = {}) {
  return {
    db,
    outputs,
    config,
    logger: createLogger({ name: 'test', level: 'silent' }),
    now: () => new Date(),
    signal: new AbortController().signal,
    ...overrides,
  };
}

async function settledAt(mentionId: string) {
  const [row] = await db
    .select({ at: schema.mentions.alertsSettledAt })
    .from(schema.mentions)
    .where(eq(schema.mentions.id, mentionId));
  return row?.at ?? null;
}

async function batchOf(mentionId: string) {
  const [row] = await db
    .select({ batch: schema.mentions.alertsBatchId })
    .from(schema.mentions)
    .where(eq(schema.mentions.id, mentionId));
  return row?.batch ?? null;
}

async function failuresOf(mentionId: string) {
  const [row] = await db
    .select({ failures: schema.mentions.alertsFailures })
    .from(schema.mentions)
    .where(eq(schema.mentions.id, mentionId));
  return row?.failures;
}

async function deliveriesFor(routeId: string) {
  return db
    .select()
    .from(schema.deliveries)
    .where(eq(schema.deliveries.routeId, routeId));
}

describe('alertsJob', () => {
  it('sends one digest of the originals whose label, parent, relevance and source match', async () => {
    const { project, insert, addRoute } = await setup();
    const complaint = await insert({});
    const doubleDebit = await insert({ label: 'double_debit' });
    const praise = await insert({
      label: 'praise',
      parentLabel: 'praise',
    });
    const quiet = await insert({ relevance: 25 });
    const hn = await insert({ sourceType: 'hn' });
    const copy = await insert({ duplicateOf: complaint });
    await addRoute(
      { label: 'complaint', minRelevance: 50, source: 'x' },
      slack,
    );
    const { outputs, sent } = fakeOutputs();
    const outcome = await alertsJob(deps(outputs), BATCH_ID, {
      projectId: project.id,
      mentionIds: [complaint, doubleDebit, praise, quiet, hn, copy],
    });
    expect(sent).toEqual([
      {
        kind: 'slack',
        mentionIds: expect.arrayContaining([
          complaint,
          doubleDebit,
        ]) as string[],
      },
    ]);
    expect(sent[0]?.mentionIds).toHaveLength(2);
    expect(outcome).toEqual({ sent: 2, failed: 0, stopped: false });
  });

  it.each([
    { name: 'a setup draft', draft: true, sample: false },
    { name: 'a sample project', draft: false, sample: true },
  ])('sends nothing for $name', async ({ draft, sample }) => {
    const { project, insert, addRoute } = await setup();
    const complaint = await insert({});
    await addRoute({ minRelevance: 0 }, slack);
    await db
      .update(schema.projects)
      .set({ draft, sample })
      .where(eq(schema.projects.id, project.id));
    const { outputs, sent } = fakeOutputs();
    expect(
      await alertsJob(deps(outputs), BATCH_ID, {
        projectId: project.id,
        mentionIds: [complaint],
      }),
    ).toEqual({ sent: 0, failed: 0, stopped: false });
    expect(sent).toEqual([]);
  });

  it('never sends a mention twice through the same route', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({});
    const routeId = await addRoute({}, slack);
    const { outputs, sent } = fakeOutputs();
    const job = { projectId: project.id, mentionIds: [mention] };
    await alertsJob(deps(outputs), BATCH_ID, job);
    await alertsJob(deps(outputs), BATCH_ID, job);
    expect(sent).toHaveLength(1);
    expect(await deliveriesFor(routeId)).toMatchObject([
      { mentionId: mention, status: 'sent', attempts: 1 },
    ]);
  });

  it('creates one Linear issue per mention and stores its link', async () => {
    const { project, insert, addRoute } = await setup();
    const first = await insert({ label: 'bug', parentLabel: 'bug' });
    const second = await insert({ label: 'bug', parentLabel: 'bug' });
    const routeId = await addRoute({ label: 'bug' }, linear);
    const { outputs, sent } = fakeOutputs();
    await alertsJob(deps(outputs), BATCH_ID, {
      projectId: project.id,
      mentionIds: [first, second],
    });
    expect(sent).toHaveLength(2);
    expect(
      (await deliveriesFor(routeId)).map((row) => row.externalUrl).sort(),
    ).toEqual(
      [
        `https://linear.app/issue/${first}`,
        `https://linear.app/issue/${second}`,
      ].sort(),
    );
  });

  it('marks a rejected delivery failed and does not retry it', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({});
    const routeId = await addRoute({}, slack);
    const rejected = fakeOutputs(
      () => new OutputRejectedError(404, { cause: null }),
    );
    const job = { projectId: project.id, mentionIds: [mention] };
    expect(await alertsJob(deps(rejected.outputs), BATCH_ID, job)).toEqual({
      sent: 0,
      failed: 1,
      stopped: false,
    });
    const healthy = fakeOutputs();
    await alertsJob(deps(healthy.outputs), BATCH_ID, job);
    expect(healthy.sent).toHaveLength(0);
    expect(await deliveriesFor(routeId)).toMatchObject([
      { status: 'failed', lastError: expect.stringContaining('404') as string },
    ]);
  });

  it('retries only the routes that failed for a transient reason', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({ label: 'bug', parentLabel: 'bug' });
    await addRoute({}, slack);
    const linearRoute = await addRoute({}, linear);
    const flaky = fakeOutputs((kind) =>
      kind === 'linear' ? new Error('socket hang up') : undefined,
    );
    const job = { projectId: project.id, mentionIds: [mention] };
    for (const attempt of [1, 2]) {
      await expect(
        alertsJob(deps(flaky.outputs), BATCH_ID, job),
      ).rejects.toThrow('Alert delivery failed');
      expect(await deliveriesFor(linearRoute)).toMatchObject([
        { status: 'retrying', attempts: attempt },
      ]);
      expect(await failuresOf(mention)).toBe(1);
    }
    expect(flaky.sent).toEqual([{ kind: 'slack', mentionIds: [mention] }]);
    const healthy = fakeOutputs();
    await alertsJob(deps(healthy.outputs), BATCH_ID, job);
    expect(healthy.sent).toEqual([{ kind: 'linear', mentionIds: [mention] }]);
    expect(await deliveriesFor(linearRoute)).toMatchObject([
      { status: 'sent', attempts: 3, lastError: null },
    ]);
    expect(await settledAt(mention)).not.toBeNull();
  });

  it('skips routes without an encryption key and routes it cannot read', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({});
    await addRoute({}, slack);
    await db.insert(schema.routes).values({
      projectId: project.id,
      match: {},
      outputType: 'slack',
      outputConfig: encryptSecret(
        JSON.stringify(slack),
        randomBytes(32).toString('base64'),
      ),
    });
    const job = { projectId: project.id, mentionIds: [mention] };
    const noKey = fakeOutputs();
    await alertsJob(
      deps(noKey.outputs, { config: { ...config, ENCRYPTION_KEY: undefined } }),
      BATCH_ID,
      job,
    );
    expect(noKey.sent).toHaveLength(0);
    const { outputs, sent } = fakeOutputs();
    expect(await alertsJob(deps(outputs), BATCH_ID, job)).toEqual({
      sent: 1,
      failed: 0,
      stopped: false,
    });
    expect(sent).toHaveLength(1);
  });

  it('settles a batch it fully evaluated, and only for its own batch', async () => {
    const { project, insert, addRoute } = await setup();
    const owned = { alertsBatchId: BATCH_ID, alertsQueuedAt: new Date() };
    const noRoutes = await insert(owned);
    const other = await insert({
      alertsBatchId: randomUUID(),
      alertsQueuedAt: new Date(),
    });
    const { outputs } = fakeOutputs();
    await alertsJob(deps(outputs), BATCH_ID, {
      projectId: project.id,
      mentionIds: [noRoutes, other],
    });
    expect(await settledAt(noRoutes)).not.toBeNull();
    expect(await settledAt(other)).toBeNull();
    const noMatch = await insert(owned);
    await addRoute({ label: 'praise' }, slack);
    await alertsJob(deps(outputs), BATCH_ID, {
      projectId: project.id,
      mentionIds: [noMatch],
    });
    expect(await settledAt(noMatch)).not.toBeNull();
  });

  it('releases instead of settling when the key is missing or a route cannot be read', async () => {
    const { project, insert, addRoute } = await setup();
    const owned = { alertsBatchId: BATCH_ID, alertsQueuedAt: new Date() };
    const keyless = await insert(owned);
    await addRoute({}, slack);
    await alertsJob(
      deps(fakeOutputs().outputs, {
        config: { ...config, ENCRYPTION_KEY: undefined },
      }),
      BATCH_ID,
      { projectId: project.id, mentionIds: [keyless] },
    );
    expect(await settledAt(keyless)).toBeNull();
    expect(await batchOf(keyless)).toBeNull();
    await db.insert(schema.routes).values({
      projectId: project.id,
      match: {},
      outputType: 'slack',
      outputConfig: encryptSecret(
        JSON.stringify(slack),
        randomBytes(32).toString('base64'),
      ),
    });
    const unreadable = await insert(owned);
    await alertsJob(deps(fakeOutputs().outputs), BATCH_ID, {
      projectId: project.id,
      mentionIds: [unreadable],
    });
    expect(await settledAt(unreadable)).toBeNull();
    expect(await batchOf(unreadable)).toBeNull();
  });

  it('skips a route created after the post was classified, but keeps a legacy route with no creation time', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({
      classifiedAt: new Date(Date.now() - 60_000),
    });
    const newer = await addRoute({}, slack);
    const legacy = await addRoute({}, slack);
    await db
      .update(schema.routes)
      .set({ createdAt: null })
      .where(eq(schema.routes.id, legacy));
    const { outputs } = fakeOutputs();
    await alertsJob(deps(outputs), BATCH_ID, {
      projectId: project.id,
      mentionIds: [mention],
    });
    expect(await deliveriesFor(newer)).toEqual([]);
    expect(await deliveriesFor(legacy)).toMatchObject([{ status: 'sent' }]);
  });

  it('blocks a second attempt of the same batch while the first has a request in flight', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({});
    const routeId = await addRoute({}, slack);
    const { outputs } = fakeOutputs();
    let sends = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let enter: () => void = () => undefined;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const gated: OutputClient = {
      ...outputs,
      sendDigest: async () => {
        sends += 1;
        enter();
        await gate;
      },
    };
    const job = { projectId: project.id, mentionIds: [mention] };
    const first = alertsJob(deps(gated), BATCH_ID, job);
    await entered;
    expect(
      await runAlerts(deps(gated), BATCH_ID, job, {
        token: randomUUID(),
        final: true,
      }),
    ).toEqual({ status: 'blocked' });
    expect(sends).toBe(1);
    release();
    await first;
    expect(sends).toBe(1);
    expect(await deliveriesFor(routeId)).toMatchObject([
      { status: 'sent', attempts: 1 },
    ]);
  });

  it('sends nothing when the destination is removed while the send waits for its lock', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({});
    const routeId = await addRoute({}, slack);
    const { outputs, sent } = fakeOutputs();
    let removeNow: () => void = () => undefined;
    const removal = new Promise<void>((resolve) => {
      removeNow = resolve;
    });
    let locked: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holder = db.transaction(async (tx) => {
      await lockRoute(tx, routeId);
      locked();
      await removal;
      await tx.delete(schema.routes).where(eq(schema.routes.id, routeId));
    });
    await holding;
    const job = alertsJob(deps(outputs), BATCH_ID, {
      projectId: project.id,
      mentionIds: [mention],
    });
    for (let tries = 0; tries < 100; tries += 1) {
      const [row] = await db.execute<{ waiting: number }>(
        sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );
      if ((row?.waiting ?? 0) > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    removeNow();
    await holder;
    await job;
    expect(sent).toEqual([]);
    expect(await deliveriesFor(routeId)).toEqual([]);
    expect(await settledAt(mention)).toBeNull();
  });

  it('marks a connected destination as needing reconnect when its webhook is gone, keeping the mention pending', async () => {
    const { project, insert } = await setup();
    const mention = await insert({});
    const [app] = await db
      .insert(schema.oauthApplications)
      .values({ provider: 'slack', generation: 1, enabled: true, secrets: 'x' })
      .returning({ id: schema.oauthApplications.id });
    const [connection] = await db
      .insert(schema.destinationConnections)
      .values({
        projectId: project.id,
        provider: 'slack',
        applicationId: app?.id ?? '',
        details: 'sealed',
      })
      .returning({ id: schema.destinationConnections.id });
    const routeId = await db.transaction((tx) =>
      addStoredRoute(tx, key, {
        projectId: project.id,
        match: {},
        output: slack,
        connectionId: connection?.id,
      }),
    );
    const { outputs } = fakeOutputs(() => new WebhookGoneError(404));
    await alertsJob(deps(outputs), BATCH_ID, {
      projectId: project.id,
      mentionIds: [mention],
    });
    const [state] = await db
      .select({ state: schema.destinationConnections.state })
      .from(schema.destinationConnections);
    expect(state?.state).toBe('needs-reconnect');
    expect(await deliveriesFor(routeId)).toEqual([]);
    expect(await settledAt(mention)).toBeNull();
    expect(await failuresOf(mention)).toBe(0);
  });

  it('still fails a manual destination whose webhook is gone, as before', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({});
    const routeId = await addRoute({}, slack);
    const { outputs } = fakeOutputs(() => new WebhookGoneError(404));
    await alertsJob(deps(outputs), BATCH_ID, {
      projectId: project.id,
      mentionIds: [mention],
    });
    expect(await deliveriesFor(routeId)).toMatchObject([{ status: 'failed' }]);
  });

  it('stops before the next Linear issue once ownership is lost and releases the batch', async () => {
    const { project, insert, addRoute } = await setup();
    const owned = { alertsBatchId: BATCH_ID, alertsQueuedAt: new Date() };
    const first = await insert(owned);
    const second = await insert(owned);
    const routeId = await addRoute({}, linear);
    const owner = new AbortController();
    const { outputs, sent } = fakeOutputs();
    const outcome = await alertsJob(
      deps(
        {
          ...outputs,
          createLinearIssue: (output, request, options) => {
            owner.abort();
            return outputs.createLinearIssue(output, request, options);
          },
        },
        { signal: owner.signal },
      ),
      BATCH_ID,
      { projectId: project.id, mentionIds: [first, second] },
    );
    expect(outcome).toEqual({ sent: 1, failed: 0, stopped: true });
    expect(sent).toHaveLength(1);
    expect(await deliveriesFor(routeId)).toMatchObject([{ status: 'sent' }]);
    const rows = await db
      .select({ batch: schema.mentions.alertsBatchId })
      .from(schema.mentions)
      .where(inArray(schema.mentions.id, [first, second]));
    expect(rows.map((row) => row.batch)).toEqual([null, null]);
  });

  it('sends nothing and releases the batch when ownership is lost before the first route', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({
      alertsBatchId: BATCH_ID,
      alertsQueuedAt: new Date(),
    });
    await addRoute({}, slack);
    const owner = new AbortController();
    owner.abort();
    const { outputs, sent } = fakeOutputs();
    expect(
      await alertsJob(deps(outputs, { signal: owner.signal }), BATCH_ID, {
        projectId: project.id,
        mentionIds: [mention],
      }),
    ).toEqual({ sent: 0, failed: 0, stopped: true });
    expect(sent).toEqual([]);
  });

  it('stops starting routes once the job budget is spent and sends the rest once each on the next run', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({});
    const routeIds: string[] = [];
    for (let index = 0; index < SLOW_ROUTES; index += 1)
      routeIds.push(await addRoute({}, slack));
    const clock = slowClock();
    const { outputs, sent } = fakeOutputs();
    const slow: OutputClient = {
      ...outputs,
      sendDigest: (output, digest, options) => {
        clock.spend(SLOW_SEND_MS);
        return outputs.sendDigest(output, digest, options);
      },
    };
    const budgeted = deps(slow, {
      now: clock.now,
      config: { ...config, OUTPUT_JOB_BUDGET_MS: JOB_BUDGET_MS },
    });
    const job = { projectId: project.id, mentionIds: [mention] };
    expect(await alertsJob(budgeted, randomUUID(), job)).toEqual({
      sent: SENDS_WITHIN_BUDGET,
      failed: 0,
      stopped: true,
    });
    expect(await batchOf(mention)).toBeNull();
    expect(await settledAt(mention)).toBeNull();
    expect(await alertsJob(budgeted, randomUUID(), job)).toEqual({
      sent: SLOW_ROUTES - SENDS_WITHIN_BUDGET,
      failed: 0,
      stopped: false,
    });
    expect(sent).toHaveLength(SLOW_ROUTES);
    for (const routeId of routeIds)
      expect(await deliveriesFor(routeId)).toMatchObject([
        { status: 'sent', attempts: 1 },
      ]);
    expect(await settledAt(mention)).not.toBeNull();
  });

  it('tries routes it has not reached before routes that keep timing out', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({});
    const routeIds: string[] = [];
    for (let index = 0; index < SLOW_ROUTES; index += 1)
      routeIds.push(await addRoute({}, slack));
    const clock = slowClock();
    const { outputs } = fakeOutputs(() => {
      clock.spend(SLOW_SEND_MS);
      return new Error('The operation was aborted due to timeout');
    });
    const budgeted = deps(outputs, {
      now: clock.now,
      config: { ...config, OUTPUT_JOB_BUDGET_MS: JOB_BUDGET_MS },
    });
    const job = { projectId: project.id, mentionIds: [mention] };
    await expect(alertsJob(budgeted, BATCH_ID, job, false)).rejects.toThrow(
      'Alert delivery failed',
    );
    const reached = async () =>
      (await Promise.all(routeIds.map(deliveriesFor))).filter(
        (rows) => rows.length > 0,
      ).length;
    expect(await reached()).toBe(SENDS_WITHIN_BUDGET);
    await expect(alertsJob(budgeted, BATCH_ID, job, false)).rejects.toThrow(
      'Alert delivery failed',
    );
    expect(await reached()).toBe(SLOW_ROUTES);
  });

  it('hands digests a delivery transport and Linear a credentialed one for the project workspace', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({ label: 'bug', parentLabel: 'bug' });
    await addRoute({}, slack);
    await addRoute({}, linear);
    const given = new Map<string, string>();
    const { outputs } = fakeOutputs();
    const tagged: Parameters<typeof mockWorkspaceFetch.mockImplementation>[0] =
      (tx, workspaceId, purpose) => () =>
        Promise.reject(new Error(`${workspaceId}:${purpose}`));
    mockWorkspaceFetch
      .mockImplementationOnce(tagged)
      .mockImplementationOnce(tagged);
    const transport = async (kind: string, fetch: OutputOptions['fetch']) => {
      const reason: unknown = await fetch(
        'https://transport.invalid',
        {},
      ).catch((error: unknown) => error);
      given.set(kind, reason instanceof Error ? reason.message : 'none');
    };
    await alertsJob(
      deps({
        ...outputs,
        sendDigest: async (output, digest, options) => {
          await transport(output.kind, options.fetch);
          return outputs.sendDigest(output, digest, options);
        },
        createLinearIssue: async (access, request, options) => {
          await transport('linear', options.fetch);
          return outputs.createLinearIssue(access, request, options);
        },
      }),
      BATCH_ID,
      { projectId: project.id, mentionIds: [mention] },
    );
    expect(given.get('slack')).toBe(`${DEFAULT_WORKSPACE_ID}:delivery`);
    expect(given.get('linear')).toBe(`${DEFAULT_WORKSPACE_ID}:credentialed`);
  });

  it('refuses a private webhook through the real policy without connecting', async () => {
    const server = createServer();
    const hits = { count: 0 };
    server.on('connection', (socket) => {
      hits.count += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (address === null || typeof address === 'string')
      throw new Error('no port');
    try {
      const { project, insert, addRoute } = await setup();
      const mention = await insert({});
      const routeId = await addRoute(
        {},
        {
          kind: 'webhook',
          url: `http://localhost:${String(address.port)}/hook`,
          secret: 'invented-secret-'.repeat(3),
        },
      );
      const refused = () =>
        expect(
          alertsJob(
            deps({
              sendDigest,
              createLinearIssue: createManualLinearIssue,
              sendSpikeAlert,
              sendBrief,
              sendBriefEmail,
              connectedLinearTransport,
              refreshLinearGrant,
            }),
            BATCH_ID,
            { projectId: project.id, mentionIds: [mention] },
          ),
        ).rejects.toThrow('Alert delivery failed');
      await refused();
      await refused();
      expect(await failuresOf(mention)).toBe(0);
      expect(await deliveriesFor(routeId)).toMatchObject([
        {
          status: 'retrying',
          lastError: expect.stringContaining(
            'Outbound request refused',
          ) as string,
        },
      ]);
      expect(hits.count).toBe(0);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
