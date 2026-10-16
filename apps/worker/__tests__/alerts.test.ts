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
  type OutboundFetch,
  type OutboundPurpose,
  type RouteMatch,
  type TestDatabase,
} from '@openlisten/core';
import {
  createTestDatabase,
  testConfig,
  testEnv,
} from '@openlisten/core/testing';
import {
  addRoute as addStoredRoute,
  OutputRejectedError,
  createLinearIssue,
  sendBriefEmail,
  sendBrief,
  sendDigest,
  sendSpikeAlert,
  type AlertMention,
  type OutputConfig,
  type OutputOptions,
} from '@openlisten/outputs';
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

import { alertsJob } from '../src/alerts/alertsJob.ts';
import type { AlertsDeps, OutputClient } from '../src/types.ts';

const { mockWorkspaceFetch } = vi.hoisted(() => ({
  mockWorkspaceFetch:
    vi.fn<(workspaceId: string, purpose: OutboundPurpose) => OutboundFetch>(),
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
    createLinearIssue: (output, request) => {
      const error = fail?.(output.kind);
      if (error !== undefined) return Promise.reject(error);
      sent.push({ kind: output.kind, mentionIds: [request.mention.id] });
      return Promise.resolve({
        created: true,
        issueUrl: `https://linear.app/issue/${request.mention.id}`,
      });
    },
    sendSpikeAlert: () => Promise.reject(new Error('unexpected spike alert')),
    sendBrief: () => Promise.reject(new Error('unexpected brief')),
    sendBriefEmail: () => Promise.reject(new Error('unexpected brief')),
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
    values: Partial<AlertMention> & { duplicateOf?: string },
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
        classifiedAt: new Date(),
        ...values,
      })
      .returning({ id: schema.mentions.id });
    if (!row) throw new Error('no mention');
    return row.id;
  };
  const addRoute = (match: RouteMatch, output: OutputConfig) =>
    addStoredRoute(db, key, {
      projectId: project.id,
      match,
      output,
    });
  return { project, insert, addRoute };
}

function deps(outputs: OutputClient, overrides: Partial<AlertsDeps> = {}) {
  return {
    db,
    outputs,
    config,
    logger: createLogger({ name: 'test', level: 'silent' }),
    now: () => new Date(),
    ...overrides,
  };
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
    const outcome = await alertsJob(deps(outputs), {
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
    expect(outcome).toEqual({ sent: 2, failed: 0 });
  });

  it('sends nothing for a project whose setup is a draft', async () => {
    const { project, insert, addRoute } = await setup();
    const complaint = await insert({});
    await addRoute({ minRelevance: 0 }, slack);
    await db
      .update(schema.projects)
      .set({ draft: true })
      .where(eq(schema.projects.id, project.id));
    const { outputs, sent } = fakeOutputs();
    expect(
      await alertsJob(deps(outputs), {
        projectId: project.id,
        mentionIds: [complaint],
      }),
    ).toEqual({ sent: 0, failed: 0 });
    expect(sent).toEqual([]);
  });

  it('never sends a mention twice through the same route', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({});
    const routeId = await addRoute({}, slack);
    const { outputs, sent } = fakeOutputs();
    const job = { projectId: project.id, mentionIds: [mention] };
    await alertsJob(deps(outputs), job);
    await alertsJob(deps(outputs), job);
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
    await alertsJob(deps(outputs), {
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
    expect(await alertsJob(deps(rejected.outputs), job)).toEqual({
      sent: 0,
      failed: 1,
    });
    const healthy = fakeOutputs();
    await alertsJob(deps(healthy.outputs), job);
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
    await expect(alertsJob(deps(flaky.outputs), job)).rejects.toThrow(
      'Alert delivery failed',
    );
    expect(await deliveriesFor(linearRoute)).toMatchObject([
      { status: 'retrying', attempts: 1 },
    ]);
    const healthy = fakeOutputs();
    await alertsJob(deps(healthy.outputs), job);
    expect(healthy.sent).toEqual([{ kind: 'linear', mentionIds: [mention] }]);
    expect(await deliveriesFor(linearRoute)).toMatchObject([
      { status: 'sent', attempts: 2, lastError: null },
    ]);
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
      job,
    );
    expect(noKey.sent).toHaveLength(0);
    const { outputs, sent } = fakeOutputs();
    expect(await alertsJob(deps(outputs), job)).toEqual({
      sent: 1,
      failed: 0,
    });
    expect(sent).toHaveLength(1);
  });

  it('sends once when two jobs deliver the same route and mention at once', async () => {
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
    const first = alertsJob(deps(gated), job);
    await entered;
    const second = alertsJob(deps(gated), job);
    await vi.waitFor(async () => {
      const [blocked] = await db.execute<{ count: string }>(
        sql`select count(*)::text as count from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`,
      );
      expect(Number(blocked?.count)).toBeGreaterThanOrEqual(1);
    });
    release();
    await Promise.all([first, second]);
    expect(sends).toBe(1);
    expect(await deliveriesFor(routeId)).toMatchObject([
      { status: 'sent', attempts: 1 },
    ]);
  });

  it('hands digests a delivery transport and Linear a credentialed one for the project workspace', async () => {
    const { project, insert, addRoute } = await setup();
    const mention = await insert({ label: 'bug', parentLabel: 'bug' });
    await addRoute({}, slack);
    await addRoute({}, linear);
    const given = new Map<string, OutputOptions['fetch']>();
    const { outputs } = fakeOutputs();
    mockWorkspaceFetch.mockClear();
    await alertsJob(
      deps({
        ...outputs,
        sendDigest: (output, digest, options) => {
          given.set(output.kind, options.fetch);
          return outputs.sendDigest(output, digest, options);
        },
        createLinearIssue: (output, request, options) => {
          given.set(output.kind, options.fetch);
          return outputs.createLinearIssue(output, request, options);
        },
      }),
      { projectId: project.id, mentionIds: [mention] },
    );
    const built = new Map(
      mockWorkspaceFetch.mock.calls.map(([workspaceId, purpose], index) => [
        mockWorkspaceFetch.mock.results[index]?.value,
        `${workspaceId}:${purpose}`,
      ]),
    );
    expect(built.get(given.get('slack'))).toBe(
      `${DEFAULT_WORKSPACE_ID}:delivery`,
    );
    expect(built.get(given.get('linear'))).toBe(
      `${DEFAULT_WORKSPACE_ID}:credentialed`,
    );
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
      await expect(
        alertsJob(
          deps({
            sendDigest,
            createLinearIssue,
            sendSpikeAlert,
            sendBrief,
            sendBriefEmail,
          }),
          { projectId: project.id, mentionIds: [mention] },
        ),
      ).rejects.toThrow('Alert delivery failed');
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
