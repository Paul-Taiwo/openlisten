import {
  createServer as createProbeServer,
  request as httpRequest,
} from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { connect as connectSocket } from 'node:net';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createMcpTokens,
  createRedis,
  createLogger,
  loadBootstrapConfig,
  runMigrations,
  schema,
  writeSettings,
  type Db,
  type DbTransaction,
  type TestDatabase,
  encryptBound,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
  seedLinearRoute,
  testPasswordHasher,
} from '@openlisten/core/testing';
import {
  addRoute,
  connectedLinearTransport,
  refreshLinearGrant,
  type LinearAccess,
} from '@openlisten/outputs';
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
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import {
  MCP_AUTH_REFUSED,
  MCP_PATH,
  UNTRUSTED_NOTE,
} from '../src/constants.ts';
import { oauthApplicationContext } from '../../core/src/crypto/oauthApplicationContext.ts';
import {
  CHILD_TIMEOUT_MS,
  PROCESS_TEST_TIMEOUT_MS,
} from '../../core/__tests__/process/ownedProcess.ts';
import { createHttpServer } from '../src/http/createHttpServer.ts';
import { createMcpServer } from '../src/server/createMcpServer.ts';
import { createMcpAuthenticator } from '../src/server/createMcpAuthenticator.ts';
import type {
  McpDeps,
  McpHttpDeps,
  McpHttpSessionOptions,
} from '../src/types.ts';

vi.setConfig({ testTimeout: PROCESS_TEST_TIMEOUT_MS });

const PROCESS_TIMEOUT_MS = 20_000;
const PROCESS_KILL_MS = 10_000;
const STDIO_CASE_MS = 2 * CHILD_TIMEOUT_MS;

const key = randomBytes(32).toString('base64');
const token = `olt_${randomBytes(32).toString('base64url')}`;
const redis = createRedis(loadBootstrapConfig(testEnv()).REDIS_URL);
const now = new Date('2026-10-14T23:30:00Z');
const env = { ...testEnv(), ENCRYPTION_KEY: key };
const config = loadBootstrapConfig(env);
const mockCreateLinearIssue = vi.fn<McpDeps['createLinearIssue']>();
const { mockWorkspaceFetch } = vi.hoisted(() => ({
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
}));
vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation(actual.workspaceFetch);
  return { ...actual, workspaceFetch: mockWorkspaceFetch };
});
let testDb: TestDatabase;
let db: Db;
const stdioTransports = new Set<StdioClientTransport>();
const rawChildren = new Map<ChildProcess, Promise<void>>();
afterEach(async () => {
  await Promise.all([...stdioTransports].map((transport) => transport.close()));
  stdioTransports.clear();
  for (const child of rawChildren.keys()) child.kill('SIGKILL');
  await Promise.all(rawChildren.values());
  rawChildren.clear();
});

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db, env);
  await writeSettings(
    db,
    env,
    DEFAULT_WORKSPACE_ID,
    { set: { BRIEF_TIMEZONE: 'Africa/Lagos' }, clear: [], revision: 1 },
    now,
    { authorize: () => Promise.resolve(true) },
  );
});

afterAll(async () => {
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

beforeEach(async () => {
  await db.delete(schema.projects);
  await db.delete(schema.users);
  await db.update(schema.workspaces).set({ status: 'active' });
  await seedIdentity(db, DEFAULT_WORKSPACE_ID, token);
  mockCreateLinearIssue.mockReset();
  mockCreateLinearIssue.mockResolvedValue({
    created: true,
    issueUrl: 'https://linear.app/team/issue/ENG-1',
  });
});

function deps(overrides: Partial<McpDeps> = {}): McpDeps {
  const connection = overrides.db ?? db;
  const tokens = createMcpTokens({
    passwords: testPasswordHasher(),
    db: connection,
    redis,
    env,
    now: () => now,
    namespace: 'test:mcp',
  });
  return {
    authenticate: (transaction) => tokens.resolve(token, transaction),
    db,
    config,
    env,
    logger: createLogger({ name: 'test', level: 'silent' }),
    createLinearIssue: mockCreateLinearIssue,
    connectedLinearTransport,
    refreshLinearGrant,
    now: () => now,
    ...overrides,
  };
}

async function seedIdentity(
  connection: Db,
  workspaceId: string,
  credential: string,
) {
  const userId = randomUUID();
  await connection.insert(schema.users).values({
    id: userId,
    email: `${userId}@example.test`,
    passwordHash: 'invented-unused-hash',
    passwordChangedAt: now,
    superAdmin: true,
  });
  await connection
    .insert(schema.memberships)
    .values({ userId, workspaceId, role: 'owner' });
  await connection.insert(schema.mcpTokens).values({
    workspaceId,
    createdBy: userId,
    name: 'Invented MCP client',
    tokenDigest: createHash('sha256').update(credential).digest('hex'),
    scopes: ['read', 'triage', 'linear-write'],
    expiresAt: new Date(Math.max(Date.now(), now.getTime()) + 86_400_000),
  });
  return userId;
}

async function connect(overrides: Partial<McpDeps> = {}) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(deps(overrides)).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  return client;
}

const textResult = z.object({
  isError: z.boolean().optional(),
  content: z.array(z.object({ type: z.literal('text'), text: z.string() })),
});

async function call(
  name: string,
  args: Record<string, unknown>,
  overrides: Partial<McpDeps> = {},
) {
  const client = await connect(overrides);
  const result = textResult.parse(
    await client.callTool({ name, arguments: args }),
  );
  const text = result.content.map((part) => part.text).join('');
  return {
    isError: result.isError === true,
    text,
    json: (): unknown => JSON.parse(text),
  };
}

async function project(name = 'Zuripay', workspaceId = DEFAULT_WORKSPACE_ID) {
  const [row] = await db
    .insert(schema.projects)
    .values({
      workspaceId,
      name,
      description: 'payments app',
    })
    .returning();
  if (!row) throw new Error('no project');
  const mention = async (
    values: Partial<typeof schema.mentions.$inferInsert>,
  ) => {
    const [saved] = await db
      .insert(schema.mentions)
      .values({
        projectId: row.id,
        sourceType: 'x',
        externalId: randomUUID(),
        url: `https://x.com/i/web/status/${randomUUID()}`,
        text: 'zuripay charged me twice',
        createdAt: new Date('2026-10-14T10:00:00Z'),
        contentHash: randomUUID(),
        ...values,
      })
      .returning({ id: schema.mentions.id });
    if (!saved) throw new Error('no mention');
    return saved.id;
  };
  return { id: row.id, name, mention };
}

const ids = (value: unknown) =>
  z
    .object({
      untrusted: z.string(),
      mentions: z.array(z.object({ id: z.string() })),
    })
    .parse(value)
    .mentions.map((item) => item.id);

describe('tool schemas', () => {
  it('offers the five tools with their required arguments and hints', async () => {
    const { tools } = await (await connect()).listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    expect([...byName.keys()].sort()).toEqual([
      'create_linear_issue_from_mention',
      'get_brief',
      'list_leads',
      'mark_handled',
      'search_mentions',
    ]);
    expect(byName.get('search_mentions')?.inputSchema.required).toBeUndefined();
    expect(byName.get('mark_handled')?.inputSchema.required).toEqual(['id']);
    expect(
      byName.get('create_linear_issue_from_mention')?.inputSchema.required,
    ).toEqual(['mention_id']);
    expect(byName.get('get_brief')?.inputSchema.required ?? []).toEqual([]);
    for (const name of ['search_mentions', 'get_brief', 'list_leads']) {
      expect(byName.get(name)?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get(name)?.description).toContain(UNTRUSTED_NOTE);
    }
    expect(byName.get('mark_handled')?.annotations?.readOnlyHint).toBe(false);
  });

  it('rejects arguments outside the schema', async () => {
    await project();
    expect((await call('search_mentions', { query: '' })).isError).toBe(true);
    expect((await call('mark_handled', { id: 'not-a-uuid' })).isError).toBe(
      true,
    );
    expect((await call('list_leads', { min_relevance: 101 })).isError).toBe(
      true,
    );
  });
});

describe('projects', () => {
  it('uses the only project, and asks for one when there are several', async () => {
    const zuripay = await project();
    await zuripay.mention({});
    expect(
      ids((await call('search_mentions', { query: 'charged' })).json()),
    ).toHaveLength(1);
    await db.insert(schema.projects).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Unfinished',
      description: 'draft',
      draft: true,
    });
    await db.insert(schema.projects).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Demo',
      description: 'sample',
      sample: true,
    });
    expect(
      ids((await call('search_mentions', { query: 'charged' })).json()),
    ).toHaveLength(1);
    expect(
      (await call('search_mentions', { query: 'charged', project: 'Demo' }))
        .isError,
    ).toBe(true);
    await project('Other');
    const ambiguous = await call('search_mentions', { query: 'charged' });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.text).toContain('Supply a project');
    expect(ambiguous.text).not.toContain('Zuripay');
    expect(
      ids(
        (
          await call('search_mentions', {
            query: 'charged',
            project: 'Zuripay',
          })
        ).json(),
      ),
    ).toHaveLength(1);
  });
});

describe('search_mentions', () => {
  it('matches words and filters by label or parent, source and time', async () => {
    const zuripay = await project();
    const pack = await zuripay.mention({
      label: 'double_debit',
      parentLabel: 'complaint',
    });
    const hn = await zuripay.mention({
      sourceType: 'hn',
      label: 'complaint',
      parentLabel: 'complaint',
    });
    const old = await zuripay.mention({
      createdAt: new Date('2026-10-01T00:00:00Z'),
    });
    const praise = await zuripay.mention({ text: 'unrelated praise' });
    await zuripay.mention({
      sourceType: 'bluesky',
      label: 'double_debit',
      parentLabel: 'complaint',
      duplicateOf: pack,
    });
    expect(
      ids((await call('search_mentions', { query: 'charged' })).json()).sort(),
    ).toEqual([pack, hn, old].sort());
    expect(
      ids(
        (await call('search_mentions', { label: 'complaint' })).json(),
      ).sort(),
    ).toEqual([pack, hn].sort());
    expect(ids((await call('search_mentions', {})).json()).sort()).toEqual(
      [pack, hn, old, praise].sort(),
    );
    expect(
      ids(
        (
          await call('search_mentions', {
            query: 'charged',
            label: 'complaint',
          })
        ).json(),
      ).sort(),
    ).toEqual([pack, hn].sort());
    expect(
      ids(
        (
          await call('search_mentions', { query: 'charged', source: 'hn' })
        ).json(),
      ),
    ).toEqual([hn]);
    expect(
      ids(
        (
          await call('search_mentions', {
            query: 'charged',
            since: '2026-10-10T00:00:00Z',
          })
        ).json(),
      ).sort(),
    ).toEqual([pack, hn].sort());
    expect(
      ids(
        (await call('search_mentions', { query: 'charged', limit: 1 })).json(),
      ),
    ).toHaveLength(1);
  });
});

describe('get_brief', () => {
  it('defaults to the latest stored brief', async () => {
    const zuripay = await project();
    expect((await call('get_brief', {})).json()).toMatchObject({
      date: null,
      found: false,
      body: null,
    });
    await db.insert(schema.briefs).values([
      { projectId: zuripay.id, date: '2026-10-11', body: 'Older', data: {} },
      { projectId: zuripay.id, date: '2026-10-12', body: 'Latest', data: {} },
    ]);
    expect((await call('get_brief', {})).json()).toMatchObject({
      date: '2026-10-12',
      found: true,
      body: 'Latest',
    });
  });

  it('reads the brief for a given date', async () => {
    const zuripay = await project();
    await db.insert(schema.briefs).values({
      projectId: zuripay.id,
      date: '2026-10-15',
      body: 'Brief body https://x.com/1',
      data: {},
    });
    expect(
      (await call('get_brief', { date: '2026-10-15' })).json(),
    ).toMatchObject({
      date: '2026-10-15',
      found: true,
      body: 'Brief body https://x.com/1',
    });
    expect(
      (await call('get_brief', { date: '2026-10-13' })).json(),
    ).toMatchObject({
      found: false,
    });
  });
});

describe('with invalid admin settings', () => {
  it('refuses mark_handled and leaves the mention unhandled', async () => {
    const zuripay = await project();
    const id = await zuripay.mention({});
    const [adminRow] = await db.select().from(schema.adminSettings);
    if (adminRow === undefined) throw new Error('admin settings missing');
    await db.update(schema.adminSettings).set({ value: '{"values":7}' });
    try {
      const result = await call('mark_handled', { id, project: 'Zuripay' });
      expect(result.isError).toBe(true);
      const [stored] = await db
        .select({ handled: schema.mentions.handled })
        .from(schema.mentions)
        .where(eq(schema.mentions.id, id));
      expect(stored?.handled).toBe(false);
    } finally {
      await db.update(schema.adminSettings).set({ value: adminRow.value });
    }
  });
});

describe('list_leads', () => {
  it('lists originals labelled lead or under lead, above the threshold', async () => {
    const zuripay = await project();
    const lead = await zuripay.mention({
      label: 'lead',
      parentLabel: 'lead',
      relevance: 90,
    });
    const packLead = await zuripay.mention({
      label: 'demo_request',
      parentLabel: 'lead',
      relevance: 75,
    });
    await zuripay.mention({
      label: 'lead',
      parentLabel: 'lead',
      relevance: 60,
    });
    await zuripay.mention({
      label: 'lead',
      parentLabel: 'lead',
      relevance: 95,
      duplicateOf: lead,
    });
    await zuripay.mention({ label: 'bug', parentLabel: 'bug', relevance: 99 });
    expect(ids((await call('list_leads', {})).json())).toEqual([
      lead,
      packLead,
    ]);
  });
});

describe('mark_handled', () => {
  it('marks a mention and its copies, and only in the given project', async () => {
    const zuripay = await project();
    const original = await zuripay.mention({});
    const copy = await zuripay.mention({ duplicateOf: original });
    const other = await project('Other');
    const foreign = await other.mention({});
    expect(
      (await call('mark_handled', { id: original, project: 'Zuripay' })).json(),
    ).toEqual({ id: original, handled: 2 });
    const rows = await db.select().from(schema.mentions);
    expect(
      rows
        .filter((row) => row.handled)
        .map((row) => row.id)
        .sort(),
    ).toEqual([original, copy].sort());
    expect(
      (await call('mark_handled', { id: foreign, project: 'Zuripay' })).isError,
    ).toBe(true);
  });
});

describe('mark_handled copies', () => {
  it('handles the original and every copy when a copy is selected', async () => {
    const zuripay = await project();
    const original = await zuripay.mention({});
    const selected = await zuripay.mention({
      duplicateOf: original,
      sourceType: 'hn',
    });
    const sibling = await zuripay.mention({
      duplicateOf: original,
      sourceType: 'rss',
    });
    expect((await call('mark_handled', { id: selected })).json()).toEqual({
      id: selected,
      handled: 3,
    });
    const rows = await db.select().from(schema.mentions);
    expect(
      rows
        .filter((row) => row.handled)
        .map((row) => row.id)
        .sort(),
    ).toEqual([original, selected, sibling].sort());
  });
});

describe('create_linear_issue_from_mention', () => {
  const linear = (teamId: string) => ({
    kind: 'linear' as const,
    apiKey: `lin_api_${teamId}`,
    teamId,
  });

  it("uses the project's Linear route and needs team_id to pick among several routed teams", async () => {
    const zuripay = await project();
    const mention = await zuripay.mention({
      label: 'bug',
      parentLabel: 'bug',
      sentiment: 'negative',
      relevance: 80,
    });
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: linear('team-a'),
      }),
    );
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: linear('team-b'),
      }),
    );
    const ambiguous = await call('create_linear_issue_from_mention', {
      mention_id: mention,
    });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.text).toContain('team-b');
    expect(
      (
        await call('create_linear_issue_from_mention', {
          mention_id: mention,
          team_id: 'team-a',
        })
      ).json(),
    ).toEqual({
      issueUrl: 'https://linear.app/team/issue/ENG-1',
      created: true,
    });
    await call('create_linear_issue_from_mention', {
      mention_id: mention,
      team_id: 'team-b',
    });
    const unrouted = await call('create_linear_issue_from_mention', {
      mention_id: mention,
      team_id: 'team-z',
    });
    expect(unrouted.isError).toBe(true);
    expect(unrouted.text).toContain('team-a');
    const used = mockCreateLinearIssue.mock.calls.map(
      ([access]): LinearAccess => access,
    );
    expect(used).toEqual([
      { teamId: 'team-a', authorization: linear('team-a').apiKey },
      { teamId: 'team-b', authorization: linear('team-b').apiKey },
    ]);
    const [firstCall] = mockCreateLinearIssue.mock.calls;
    if (firstCall === undefined) throw new Error('no Linear call');
    expect(firstCall[1].mention.id).toBe(mention);
    const built = mockWorkspaceFetch.mock.calls
      .slice(-2)
      .map(([, workspaceId, purpose]) => `${workspaceId}:${purpose}`);
    expect(built).toEqual([
      `${DEFAULT_WORKSPACE_ID}:credentialed`,
      `${DEFAULT_WORKSPACE_ID}:credentialed`,
    ]);
    await expect(
      firstCall[2].fetch('https://169.254.169.254/'),
    ).rejects.toMatchObject({ kind: 'address', dispatched: false });
  });

  it('refuses without a Linear route or for an unclassified mention', async () => {
    const zuripay = await project();
    const unclassified = await zuripay.mention({});
    const classified = await zuripay.mention({
      label: 'bug',
      parentLabel: 'bug',
      sentiment: 'negative',
      relevance: 80,
    });
    expect(
      (
        await call('create_linear_issue_from_mention', {
          mention_id: classified,
        })
      ).isError,
    ).toBe(true);
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: linear('team-a'),
      }),
    );
    expect(
      (
        await call('create_linear_issue_from_mention', {
          mention_id: unclassified,
        })
      ).isError,
    ).toBe(true);
    expect(mockCreateLinearIssue).not.toHaveBeenCalled();
  });

  it('refuses while any saved route in the workspace cannot be read', async () => {
    const zuripay = await project();
    const classified = await zuripay.mention({
      label: 'bug',
      parentLabel: 'bug',
      sentiment: 'negative',
      relevance: 80,
    });
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: zuripay.id,
        match: {},
        output: linear('team-a'),
      }),
    );
    await db.insert(schema.routes).values({
      projectId: zuripay.id,
      match: {},
      outputType: 'slack',
      outputConfig: 'v2.garbage',
    });
    const result = await call('create_linear_issue_from_mention', {
      mention_id: classified,
    });
    expect(result.isError).toBe(true);
    expect(mockCreateLinearIssue).not.toHaveBeenCalled();
  });

  describe('through a connected Linear destination', () => {
    const issue = {
      id: 'issue-1',
      url: 'https://linear.app/northwind/issue/PAY-1/double-debit',
    };
    const replies = [
      { data: { attachmentsForURL: { nodes: [] } } },
      { data: { issues: { nodes: [] } } },
      { data: { issueCreate: { success: true, issue } } },
      { data: { attachmentCreate: { success: true } } },
    ];
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    afterEach(async () => {
      await db.delete(schema.destinationRequests);
      await db.delete(schema.routes);
      await db.delete(schema.destinationConnections);
      await db.delete(schema.oauthApplications);
    });

    async function connected(
      respond: (index: number) => Response | Promise<Response>,
    ) {
      const zuripay = await project();
      const mention = await zuripay.mention({
        label: 'bug',
        parentLabel: 'bug',
        sentiment: 'negative',
        relevance: 80,
      });
      const appId = randomUUID();
      await db.insert(schema.oauthApplications).values({
        id: appId,
        provider: 'linear',
        generation: 1,
        enabled: true,
        secrets: encryptBound(
          JSON.stringify({ clientId: 'invented', clientSecret: 'invented' }),
          key,
          oauthApplicationContext('linear', appId),
        ),
      });
      await seedLinearRoute(db, key, {
        workspaceId: DEFAULT_WORKSPACE_ID,
        projectId: zuripay.id,
        applicationId: appId,
        accessExpiresAt: new Date(Date.now() + 3_600_000),
      });
      const calls: string[] = [];
      const overrides: Partial<McpDeps> = {
        connectedLinearTransport: (store, secret, access, options) =>
          connectedLinearTransport(store, secret, access, {
            ...options,
            fetch: (input, init) => {
              calls.push(typeof init?.body === 'string' ? init.body : '');
              return Promise.resolve(respond(calls.length - 1));
            },
          }),
      };
      return { mention, calls, overrides };
    }

    it('creates the issue through request admission, not the manual path', async () => {
      const { mention, calls, overrides } = await connected((index) =>
        json(replies[index]),
      );
      const result = await call(
        'create_linear_issue_from_mention',
        { mention_id: mention },
        overrides,
      );
      expect(result.json()).toEqual({ issueUrl: issue.url, created: true });
      expect(calls).toHaveLength(4);
      expect(mockCreateLinearIssue).not.toHaveBeenCalled();
      const requests = await db.select().from(schema.destinationRequests);
      expect(requests.every((row) => row.state === 'finished')).toBe(true);
    });

    it('stops at the next request when the token is revoked mid-call', async () => {
      const { mention, calls, overrides } = await connected(async (index) => {
        if (index === 1)
          await db
            .update(schema.mcpTokens)
            .set({ revokedAt: new Date(now.getTime() - 1000) });
        return json(replies[index]);
      });
      const result = await call(
        'create_linear_issue_from_mention',
        { mention_id: mention },
        overrides,
      );
      expect(result.isError).toBe(true);
      expect(result.text).toContain('can’t send right now');
      expect(calls).toHaveLength(2);
    });

    it('reports an unconfirmed create instead of retrying it', async () => {
      const { mention, calls, overrides } = await connected((index) =>
        index < 2 ? json(replies[index]) : json({}, 503),
      );
      const result = await call(
        'create_linear_issue_from_mention',
        { mention_id: mention },
        overrides,
      );
      expect(result.isError).toBe(true);
      expect(result.text).toContain('couldn’t confirm');
      expect(calls).toHaveLength(3);
      const [create] = await db
        .select()
        .from(schema.destinationRequests)
        .where(eq(schema.destinationRequests.operation, 'issue-create'));
      expect(create?.state).toBe('uncertain');
    });
  });
});

describe('HTTP transport', () => {
  async function serve(
    options?: McpHttpSessionOptions,
    overrides: Partial<McpHttpDeps> = {},
  ) {
    const tokens = createMcpTokens({
      passwords: testPasswordHasher(),
      db,
      redis,
      env,
      now: () => now,
      namespace: 'test:mcp',
    });
    const server = createHttpServer(
      {
        ...deps(),
        resolveToken: (credential, transaction) =>
          tokens.resolve(credential, transaction),
        ...overrides,
      },
      options,
    );
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = z.object({ port: z.number() }).parse(server.address());
    return {
      server,
      url: new URL(`http://127.0.0.1:${String(port)}${MCP_PATH}`),
    };
  }

  const initializeBody = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '0' },
    },
  });
  const post = (url: URL, headers: Record<string, string>) =>
    fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: initializeBody,
    });

  const smallLimits: McpHttpSessionOptions = {
    idleMs: 1000,
    sweepMs: 20,
    maxSessions: 2,
    maxTokenSessions: 1,
    maxWorkspaceSessions: 2,
  };
  const sessionId = (response: Response) =>
    z.uuid().parse(response.headers.get('mcp-session-id'));
  const list = (url: URL, credential: string, id: string) =>
    fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${credential}`,
        'mcp-session-id': id,
        'mcp-protocol-version': '2025-06-18',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });

  it('binds POST, GET and DELETE to the original token, including another token of the same creator', async () => {
    await project();
    const [original] = await db.select().from(schema.mcpTokens);
    if (!original) throw new Error('fixture missing');
    const sameCreator = `olt_${randomBytes(32).toString('base64url')}`;
    await db.insert(schema.mcpTokens).values({
      workspaceId: original.workspaceId,
      createdBy: original.createdBy,
      name: 'Separate credential',
      tokenDigest: createHash('sha256').update(sameCreator).digest('hex'),
      scopes: ['read'],
      expiresAt: original.expiresAt,
    });
    const sameWorkspace = `olt_${randomBytes(32).toString('base64url')}`;
    await seedIdentity(db, DEFAULT_WORKSPACE_ID, sameWorkspace);
    const otherWorkspace = randomUUID();
    await db
      .insert(schema.workspaces)
      .values({ id: otherWorkspace, name: 'Other' });
    const foreign = `olt_${randomBytes(32).toString('base64url')}`;
    await seedIdentity(db, otherWorkspace, foreign);
    const { server, url } = await serve();
    try {
      const initialized = await post(url, { authorization: `Bearer ${token}` });
      const id = sessionId(initialized);
      expect(initialized.status).toBe(200);
      for (const credential of [sameCreator, sameWorkspace, foreign]) {
        expect((await list(url, credential, id)).status).toBe(404);
        for (const method of ['GET', 'DELETE']) {
          const response = await fetch(url, {
            method,
            headers: {
              authorization: `Bearer ${credential}`,
              'mcp-session-id': id,
            },
          });
          expect(response.status).toBe(404);
          expect(await response.text()).not.toContain(otherWorkspace);
        }
      }
      expect((await list(url, token, id)).status).toBe(200);
      const reconnect = await fetch(url, {
        headers: {
          authorization: `Bearer ${token}`,
          'mcp-session-id': id,
          accept: 'text/event-stream',
        },
      });
      expect(reconnect.status).toBe(200);
      await reconnect.body?.cancel();
      const deleted = await fetch(url, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${token}`, 'mcp-session-id': id },
      });
      expect(deleted.status).toBe(200);
      expect((await list(url, token, id)).status).toBe(404);
    } finally {
      server.close();
    }
  });

  it('bounds sessions globally and per token, and frees capacity after DELETE and idle expiry', async () => {
    let clock = now;
    const otherToken = `olt_${randomBytes(32).toString('base64url')}`;
    await seedIdentity(db, DEFAULT_WORKSPACE_ID, otherToken);
    const thirdToken = `olt_${randomBytes(32).toString('base64url')}`;
    await seedIdentity(db, DEFAULT_WORKSPACE_ID, thirdToken);
    const { server, url } = await serve(smallLimits, { now: () => clock });
    try {
      const id = sessionId(
        await post(url, { authorization: `Bearer ${token}` }),
      );
      expect(
        (await post(url, { authorization: `Bearer ${token}` })).status,
      ).toBe(429);
      expect(
        (await post(url, { authorization: `Bearer ${otherToken}` })).status,
      ).toBe(200);
      expect(
        (await post(url, { authorization: `Bearer ${thirdToken}` })).status,
      ).toBe(429);
      await fetch(url, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${token}`, 'mcp-session-id': id },
      });
      await expect
        .poll(
          async () =>
            (await post(url, { authorization: `Bearer ${thirdToken}` })).status,
        )
        .toBe(200);
      clock = new Date(now.getTime() + smallLimits.idleMs + 1);
      expect((await list(url, token, id)).status).toBe(404);
      await expect
        .poll(
          async () =>
            (await post(url, { authorization: `Bearer ${token}` })).status,
        )
        .toBe(200);
    } finally {
      server.close();
    }
  });

  it('keeps room for other workspaces when one workspace reaches its session cap', async () => {
    const second = `olt_${randomBytes(32).toString('base64url')}`;
    const third = `olt_${randomBytes(32).toString('base64url')}`;
    for (const credential of [second, third])
      await seedIdentity(db, DEFAULT_WORKSPACE_ID, credential);
    const otherWorkspace = randomUUID();
    await db
      .insert(schema.workspaces)
      .values({ id: otherWorkspace, name: 'Other' });
    const foreign = `olt_${randomBytes(32).toString('base64url')}`;
    await seedIdentity(db, otherWorkspace, foreign);
    const { server, url } = await serve({
      ...smallLimits,
      maxSessions: 3,
      maxWorkspaceSessions: 2,
    });
    try {
      for (const credential of [token, second])
        expect(
          (await post(url, { authorization: `Bearer ${credential}` })).status,
        ).toBe(200);
      expect(
        (await post(url, { authorization: `Bearer ${third}` })).status,
      ).toBe(429);
      expect(
        (await post(url, { authorization: `Bearer ${foreign}` })).status,
      ).toBe(200);
    } finally {
      server.close();
    }
  });

  it('retires a revoked token’s session on its next request', async () => {
    const otherWorkspace = randomUUID();
    await db
      .insert(schema.workspaces)
      .values({ id: otherWorkspace, name: 'Other' });
    const foreign = `olt_${randomBytes(32).toString('base64url')}`;
    await seedIdentity(db, otherWorkspace, foreign);
    const { server, url } = await serve({ ...smallLimits, maxSessions: 1 });
    try {
      const id = sessionId(
        await post(url, { authorization: `Bearer ${token}` }),
      );
      expect(
        (await post(url, { authorization: `Bearer ${foreign}` })).status,
      ).toBe(429);
      await db
        .update(schema.mcpTokens)
        .set({ revokedAt: now })
        .where(eq(schema.mcpTokens.workspaceId, DEFAULT_WORKSPACE_ID));
      expect((await list(url, token, id)).status).toBe(401);
      await expect
        .poll(
          async () =>
            (await post(url, { authorization: `Bearer ${foreign}` })).status,
        )
        .toBe(200);
    } finally {
      server.close();
    }
  });

  it.each(['expiry', 'disabled', 'removed', 'suspended'])(
    'refuses a %s identity before session reuse on every HTTP method',
    async (change) => {
      const { server, url } = await serve();
      try {
        const id = sessionId(
          await post(url, { authorization: `Bearer ${token}` }),
        );
        if (change === 'expiry')
          await db.update(schema.mcpTokens).set({ expiresAt: now });
        if (change === 'disabled')
          await db.update(schema.users).set({ disabledAt: now });
        if (change === 'removed') await db.delete(schema.memberships);
        if (change === 'suspended')
          await db.update(schema.workspaces).set({ status: 'suspended' });
        expect((await list(url, token, id)).status).toBe(401);
        for (const method of ['GET', 'DELETE']) {
          expect(
            (
              await fetch(url, {
                method,
                headers: {
                  authorization: `Bearer ${token}`,
                  'mcp-session-id': id,
                },
              })
            ).status,
          ).toBe(401);
        }
      } finally {
        server.close();
      }
    },
  );

  it('accepts the public address host and still refuses others', async () => {
    const { server, url } = await serve(undefined, {
      config: { ...deps().config, MCP_PUBLIC_URL: 'https://mcp.example.test' },
    });
    const statusFor = (host: string) =>
      new Promise<number | undefined>((resolve, reject) => {
        const request = httpRequest(
          url,
          { method: 'POST', headers: { host } },
          (response) => {
            response.resume();
            resolve(response.statusCode);
          },
        );
        request.on('error', reject);
        request.end();
      });
    try {
      expect(await statusFor('mcp.example.test')).toBe(401);
      expect(await statusFor('attacker.example')).toBe(403);
    } finally {
      server.close();
    }
  });

  it('validates Host, methods, content and session headers without reserving unusable sessions', async () => {
    const { server, url } = await serve(smallLimits);
    try {
      const hostileHost = await new Promise<number | undefined>(
        (resolve, reject) => {
          const request = httpRequest(
            url,
            { headers: { host: 'attacker.example' } },
            (response) => {
              response.resume();
              resolve(response.statusCode);
            },
          );
          request.on('error', reject);
          request.end();
        },
      );
      expect(hostileHost).toBe(403);
      expect(
        (
          await fetch(url, {
            method: 'PUT',
            headers: { authorization: `Bearer ${token}` },
          })
        ).status,
      ).toBe(405);
      expect(
        (
          await post(url, {
            authorization: `Bearer ${token}`,
            'content-type': 'text/plain',
          })
        ).status,
      ).toBe(415);
      expect(
        (
          await post(url, {
            authorization: `Bearer ${token}`,
            'mcp-session-id': 'bad',
          })
        ).status,
      ).toBe(404);
      expect((await list(url, token, randomUUID())).status).toBe(404);
      await expect
        .poll(
          async () =>
            (await post(url, { authorization: `Bearer ${token}` })).status,
        )
        .toBe(200);
    } finally {
      server.close();
    }
  });

  it('intersects a live demoted role on an existing HTTP session', async () => {
    const p = await project();
    const mentionId = await p.mention({});
    const { server, url } = await serve();
    const client = new Client({ name: 'role-change', version: '0' });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(url, {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        }),
      );
      await db.update(schema.memberships).set({ role: 'member' });
      const denied = textResult.parse(
        await client.callTool({
          name: 'create_linear_issue_from_mention',
          arguments: { mention_id: mentionId },
        }),
      );
      expect(denied.isError).toBe(true);
      expect(mockCreateLinearIssue).not.toHaveBeenCalled();
      const readable = textResult.parse(
        await client.callTool({
          name: 'search_mentions',
          arguments: { query: 'charged' },
        }),
      );
      expect(readable.isError).not.toBe(true);
    } finally {
      await client.close();
      server.close();
    }
  });

  it.each(['deleted', 'idle', 'shutdown'])(
    'retires the %s session while letting its admitted tool call finish',
    async (retirement) => {
      await project();
      const tokens = createMcpTokens({
        passwords: testPasswordHasher(),
        db,
        redis,
        env,
        now: () => now,
        namespace: 'test:mcp',
      });
      let clock = now;
      let calls = 0;
      let hold = false;
      let entered: () => void = () => undefined;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const { server, url } = await serve(smallLimits, {
        now: () => clock,
        resolveToken: async (credential, transaction) => {
          if (hold && ++calls === 2) {
            entered();
            await gate;
          }
          return tokens.resolve(credential, transaction);
        },
      });
      let pending: Promise<Response> | undefined;
      let closed: Promise<void> | undefined;
      try {
        const id = sessionId(
          await post(url, { authorization: `Bearer ${token}` }),
        );
        hold = true;
        pending = fetch(url, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'mcp-session-id': id,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'get_brief', arguments: { date: '2026-10-14' } },
          }),
        });
        await started;
        if (retirement === 'deleted')
          expect(
            (
              await fetch(url, {
                method: 'DELETE',
                headers: {
                  authorization: `Bearer ${token}`,
                  'mcp-session-id': id,
                },
              })
            ).status,
          ).toBe(200);
        if (retirement === 'idle')
          clock = new Date(now.getTime() + smallLimits.idleMs + 1);
        if (retirement === 'shutdown') {
          closed = new Promise<void>((resolve, reject) => {
            server.close((error) => {
              if (error) reject(error);
              else resolve();
            });
          });
          expect(server.listening).toBe(false);
        } else {
          expect((await list(url, token, id)).status).toBe(404);
          expect(
            (await post(url, { authorization: `Bearer ${token}` })).status,
          ).toBe(429);
        }
        release();
        const completed = await pending;
        expect(completed.status).toBe(200);
        const response = z
          .object({ id: z.literal(3), result: textResult })
          .parse(await completed.json());
        expect(response.result.isError).not.toBe(true);
      } finally {
        release();
        await pending;
        if (closed !== undefined) await closed;
        else server.close();
      }
    },
  );

  it('expires an idle reconnect stream and closes open streams on server shutdown', async () => {
    let clock = now;
    const { server, url } = await serve(smallLimits, { now: () => clock });
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const id = sessionId(
        await post(url, { authorization: `Bearer ${token}` }),
      );
      const stream = await fetch(url, {
        headers: {
          authorization: `Bearer ${token}`,
          'mcp-session-id': id,
          accept: 'text/event-stream',
        },
      });
      reader = stream.body?.getReader();
      clock = new Date(now.getTime() + smallLimits.idleMs + 1);
      const drain = async () => {
        if (reader) {
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
          }
        }
      };
      await drain();
      expect((await list(url, token, id)).status).toBe(404);
      const next = sessionId(
        await post(url, { authorization: `Bearer ${token}` }),
      );
      const reconnect = await fetch(url, {
        headers: {
          authorization: `Bearer ${token}`,
          'mcp-session-id': next,
          accept: 'text/event-stream',
        },
      });
      reader = reconnect.body?.getReader();
      const closed = new Promise<void>((resolve, reject) =>
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        }),
      );
      await drain();
      await closed;
    } finally {
      await reader?.cancel();
      if (server.listening) server.close();
    }
  });

  it('accepts a lowercase bearer scheme and rejects a foreign Origin', async () => {
    await project();
    const { server, url } = await serve();
    try {
      expect(
        (await post(url, { authorization: `bearer ${token}` })).status,
      ).toBe(200);
      expect(
        (
          await post(url, {
            authorization: `Bearer ${token}`,
            origin: 'https://attacker.example',
          })
        ).status,
      ).toBe(403);
    } finally {
      server.close();
    }
  });

  it('answers a malformed request target with 400 and keeps serving', async () => {
    await project();
    const { server, url } = await serve();
    try {
      const status = await new Promise<string>((resolve, reject) => {
        const socket = connectSocket(Number(url.port), url.hostname, () => {
          socket.write(
            'GET //[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n',
          );
        });
        let reply = '';
        socket.on('data', (chunk: Buffer) => {
          reply += chunk.toString();
        });
        socket.on('end', () => {
          resolve(z.string().parse(reply.split(' ')[1]));
        });
        socket.on('error', reject);
      });
      expect(status).toBe('400');
      expect(
        (await post(url, { authorization: `Bearer ${token}` })).status,
      ).toBe(200);
    } finally {
      server.close();
    }
  });

  it('rejects a missing or wrong bearer token and serves the right one', async () => {
    await project();
    const { server, url } = await serve();
    try {
      expect((await post(url, {})).status).toBe(401);
      expect(
        (await post(url, { authorization: `Bearer ${token}x` })).status,
      ).toBe(401);
      expect((await post(url, { authorization: token })).status).toBe(401);
      const client = new Client({ name: 'test', version: '0.0.0' });
      await client.connect(
        new StreamableHTTPClientTransport(url, {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        }),
      );
      expect((await client.listTools()).tools).toHaveLength(5);
      await client.close();
    } finally {
      server.close();
    }
  });

  it('revalidates an HTTP credential after initialization and authenticates GET and DELETE too', async () => {
    await project();
    const { server, url } = await serve();
    const client = new Client({ name: 'live-http-test', version: '0' });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(url, {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        }),
      );
      expect(
        textResult.parse(
          await client.callTool({
            name: 'search_mentions',
            arguments: { query: 'charged' },
          }),
        ).isError,
      ).not.toBe(true);
      await db.update(schema.mcpTokens).set({ revokedAt: now });
      await expect(
        client.callTool({
          name: 'search_mentions',
          arguments: { query: 'charged' },
        }),
      ).rejects.toThrow();
      for (const method of ['GET', 'DELETE']) {
        expect((await fetch(url, { method })).status).toBe(401);
        expect(
          (
            await fetch(url, {
              method,
              headers: { authorization: `Bearer ${token}` },
            })
          ).status,
        ).toBe(401);
      }
      expect(
        (
          await post(url, {
            authorization: 'Bearer invented-retired-global-token',
          })
        ).status,
      ).toBe(401);
    } finally {
      await client.close();
      server.close();
    }
  });
});

describe('workspace token isolation', () => {
  it('scopes all five tools, defaults and errors to the token workspace', async () => {
    const otherWorkspace = randomUUID();
    await db
      .insert(schema.workspaces)
      .values({ id: otherWorkspace, name: 'Hidden workspace' });
    const otherToken = `olt_${randomBytes(32).toString('base64url')}`;
    await seedIdentity(db, otherWorkspace, otherToken);
    const a = await project('Same name');
    const b = await project('Same name', otherWorkspace);
    const values: Partial<typeof schema.mentions.$inferInsert> = {
      label: 'lead',
      parentLabel: 'lead',
      relevance: 90,
      sentiment: 'positive',
    };
    const mentionA = await a.mention(values);
    const mentionB = await b.mention(values);
    await db.insert(schema.briefs).values([
      { projectId: a.id, date: '2026-10-14', body: 'Only A brief', data: {} },
      { projectId: b.id, date: '2026-10-14', body: 'Hidden B brief', data: {} },
    ]);
    const reader = createMcpTokens({
      passwords: testPasswordHasher(),
      db,
      redis,
      env,
      now: () => now,
      namespace: 'test:mcp',
    });
    const otherDeps = {
      authenticate: (transaction?: DbTransaction) =>
        reader.resolve(otherToken, transaction),
    };
    expect(
      ids((await call('search_mentions', { query: 'charged' })).json()),
    ).toEqual([mentionA]);
    expect(ids((await call('list_leads', {})).json())).toEqual([mentionA]);
    expect(
      (await call('get_brief', { date: '2026-10-14' })).json(),
    ).toMatchObject({ body: 'Only A brief' });
    expect(
      ids(
        (await call('search_mentions', { query: 'charged' }, otherDeps)).json(),
      ),
    ).toEqual([mentionB]);
    expect(ids((await call('list_leads', {}, otherDeps)).json())).toEqual([
      mentionB,
    ]);
    expect(
      (await call('get_brief', { date: '2026-10-14' }, otherDeps)).json(),
    ).toMatchObject({ body: 'Hidden B brief' });
    for (const [tool, args] of [
      ['search_mentions', { query: 'charged', project: b.id }],
      ['get_brief', { date: '2026-10-14', project: b.id }],
      ['list_leads', { project: b.id }],
      ['mark_handled', { id: mentionB }],
      ['create_linear_issue_from_mention', { mention_id: mentionB }],
    ] as const) {
      const result = await call(tool, args);
      expect(result.isError).toBe(true);
      expect(result.text).not.toContain('Hidden');
      expect(result.text).not.toContain(b.id);
      expect(result.text).not.toContain(mentionB);
    }
    expect(mockCreateLinearIssue).not.toHaveBeenCalled();
    await call('mark_handled', { id: mentionA });
    const [storedB] = await db
      .select()
      .from(schema.mentions)
      .where(eq(schema.mentions.id, mentionB));
    expect(storedB?.handled).toBe(false);
    await call('mark_handled', { id: mentionB }, otherDeps);
    for (const [p, id, team] of [
      [a, mentionA, 'team-a'],
      [b, mentionB, 'team-b'],
    ] as const) {
      await db.transaction((tx) =>
        addRoute(tx, key, {
          projectId: p.id,
          name: team,
          match: {},
          output: { kind: 'linear', apiKey: `invented-${team}`, teamId: team },
        }),
      );
      expect(
        (
          await call(
            'create_linear_issue_from_mention',
            { mention_id: id },
            p.id === a.id ? {} : otherDeps,
          )
        ).isError,
      ).toBe(false);
    }
    expect(
      mockCreateLinearIssue.mock.calls.map(([output, request]) => [
        output.teamId,
        request.project.id,
      ]),
    ).toEqual([
      ['team-a', a.id],
      ['team-b', b.id],
    ]);
  });

  it.each(['revoked', 'expired', 'removed', 'disabled', 'suspended'] as const)(
    'revalidates %s authority on an existing connection',
    async (change) => {
      await project();
      const client = await connect();
      const read = () =>
        client.callTool({
          name: 'search_mentions',
          arguments: { query: 'charged' },
        });
      try {
        expect(textResult.parse(await read()).isError).not.toBe(true);
        if (change === 'revoked')
          await db.update(schema.mcpTokens).set({ revokedAt: now });
        if (change === 'expired')
          await db.update(schema.mcpTokens).set({ expiresAt: now });
        if (change === 'removed') await db.delete(schema.memberships);
        if (change === 'disabled')
          await db.update(schema.users).set({ disabledAt: now });
        if (change === 'suspended')
          await db.update(schema.workspaces).set({ status: 'suspended' });
        expect(textResult.parse(await read()).isError).toBe(true);
      } finally {
        await client.close();
      }
    },
  );

  it('intersects stored scopes and live role, including a gate on each Linear request', async () => {
    const a = await project();
    const id = await a.mention({
      label: 'lead',
      parentLabel: 'lead',
      sentiment: 'positive',
      relevance: 90,
    });
    await db.transaction((tx) =>
      addRoute(tx, key, {
        projectId: a.id,
        name: 'Linear',
        match: {},
        output: {
          kind: 'linear',
          apiKey: 'invented-linear-secret',
          teamId: 'team',
        },
      }),
    );
    await db.update(schema.mcpTokens).set({ scopes: ['read'] });
    expect((await call('mark_handled', { id })).isError).toBe(true);
    expect(
      (await call('create_linear_issue_from_mention', { mention_id: id }))
        .isError,
    ).toBe(true);
    await db
      .update(schema.mcpTokens)
      .set({ scopes: ['read', 'triage', 'linear-write'] });
    await db.update(schema.memberships).set({ role: 'member' });
    expect((await call('search_mentions', { query: 'charged' })).isError).toBe(
      false,
    );
    expect((await call('mark_handled', { id })).isError).toBe(false);
    expect(
      (await call('create_linear_issue_from_mention', { mention_id: id }))
        .isError,
    ).toBe(true);
    await db.update(schema.memberships).set({ role: 'owner' });
    mockCreateLinearIssue.mockImplementationOnce(
      async (output, request, options) => {
        await db.update(schema.mcpTokens).set({ revokedAt: now });
        await options.fetch('https://169.254.169.254/');
        throw new Error('unreachable');
      },
    );
    const result = await call('create_linear_issue_from_mention', {
      mention_id: id,
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('cannot perform');
  });
});

describe('authenticated stdio process', () => {
  function launch(extra: string[], infra: string) {
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const transport = new StdioClientTransport({
      command: 'pnpm',
      args: [
        '--silent',
        '--dir',
        root,
        'mcp:stdio',
        '--infra-env',
        infra,
        ...extra,
      ],
      cwd: root,
      env: {
        DATABASE_URL: testDb.url,
        REDIS_URL: config.REDIS_URL,
        NODE_OPTIONS: `--import ${join(root, 'node_modules/tsx/dist/loader.mjs')} --import ${join(root, 'packages/core/__tests__/egress/egressSetup.ts')} --import ${join(root, 'packages/core/__tests__/process/denyRepositoryEnv.ts')}`,
        MCP_BEARER_TOKEN: 'invented-retired-global-token-never-authorizes',
      },
      stderr: 'pipe',
    });
    stdioTransports.add(transport);
    let diagnostics = '';
    transport.stderr?.on('data', (chunk: Buffer) => {
      diagnostics += chunk.toString();
    });
    const client = new Client({ name: 'stdio-test', version: '0' });
    const errors: Error[] = [];
    client.onerror = (error) => errors.push(error);
    return { client, transport, errors, diagnostics: () => diagnostics };
  }

  it.each([
    'revoked',
    'expired',
    'removed',
    'disabled',
    'suspended',
    'demoted',
    'scopes-reduced',
  ] as const)(
    'revalidates %s authority through the running stdio process',
    async (change) => {
      const dir = await mkdtemp(join(tmpdir(), 'openlisten-mcp-stdio-'));
      const infra = join(dir, 'infra');
      const tokenFile = join(dir, 'token');
      await writeFile(
        infra,
        `DATABASE_URL=${testDb.url}\nREDIS_URL=${config.REDIS_URL}\nENCRYPTION_KEY=${key}\n`,
        { mode: 0o600 },
      );
      await writeFile(tokenFile, `${token}\n`, { mode: 0o600 });
      const a = await project();
      const mention = await a.mention({});
      const running = launch(['--token-file', tokenFile], infra);
      try {
        await running.client.connect(running.transport, {
          timeout: CHILD_TIMEOUT_MS,
        });
        const result = textResult.parse(
          await running.client.callTool({
            name: 'search_mentions',
            arguments: { query: 'charged' },
          }),
        );
        expect(result.isError).not.toBe(true);
        expect(result.content[0]?.text).toContain(mention);
        expect(running.errors).toEqual([]);
        const written = textResult.parse(
          await running.client.callTool({
            name: 'mark_handled',
            arguments: { id: mention },
          }),
        );
        expect(written.isError).not.toBe(true);
        const [handled] = await db
          .select({ handled: schema.mentions.handled })
          .from(schema.mentions)
          .where(eq(schema.mentions.id, mention));
        expect(handled?.handled).toBe(true);
        if (change === 'revoked')
          await db.update(schema.mcpTokens).set({ revokedAt: now });
        if (change === 'expired')
          await db.update(schema.mcpTokens).set({ expiresAt: now });
        if (change === 'removed') await db.delete(schema.memberships);
        if (change === 'disabled')
          await db.update(schema.users).set({ disabledAt: now });
        if (change === 'suspended')
          await db.update(schema.workspaces).set({ status: 'suspended' });
        if (change === 'demoted')
          await db.update(schema.memberships).set({ role: 'member' });
        if (change === 'scopes-reduced')
          await db.update(schema.mcpTokens).set({ scopes: ['read'] });
        if (change === 'demoted' || change === 'scopes-reduced') {
          expect(
            textResult.parse(
              await running.client.callTool({
                name: 'search_mentions',
                arguments: { query: 'charged' },
              }),
            ).isError,
          ).not.toBe(true);
        }
        const refused = textResult.parse(
          await running.client.callTool({
            ...(change === 'demoted'
              ? {
                  name: 'create_linear_issue_from_mention',
                  arguments: { mention_id: mention },
                }
              : change === 'scopes-reduced'
                ? { name: 'mark_handled', arguments: { id: mention } }
                : {
                    name: 'search_mentions',
                    arguments: { query: 'charged' },
                  }),
          }),
        );
        expect(refused.isError).toBe(true);
        expect(refused.content[0]?.text).toContain(MCP_AUTH_REFUSED);
        expect(running.diagnostics()).not.toContain(token);
        expect(running.diagnostics()).not.toContain(key);
        expect(running.diagnostics()).not.toContain(
          'invented-retired-global-token-never-authorizes',
        );
      } finally {
        await running.client.close();
        await running.transport.close();
        stdioTransports.delete(running.transport);
        await rm(dir, { recursive: true, force: true });
      }
    },
    STDIO_CASE_MS,
  );

  it(
    'refuses foreign project and mention targets through stdio without disclosing their data',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'openlisten-mcp-stdio-'));
      const infra = join(dir, 'infra');
      const tokenFile = join(dir, 'token');
      await writeFile(
        infra,
        `DATABASE_URL=${testDb.url}\nREDIS_URL=${config.REDIS_URL}\n`,
        { mode: 0o600 },
      );
      await writeFile(tokenFile, token, { mode: 0o600 });
      const workspaceId = randomUUID();
      await db
        .insert(schema.workspaces)
        .values({ id: workspaceId, name: 'Foreign stdio workspace' });
      const own = await project('Own stdio project');
      const ownMention = await own.mention({});
      const foreign = await project('Foreign stdio project', workspaceId);
      const foreignMention = await foreign.mention({
        text: 'invented foreign stdio content',
      });
      const running = launch(['--token-file', tokenFile], infra);
      try {
        await running.client.connect(running.transport, {
          timeout: CHILD_TIMEOUT_MS,
        });
        const ownResult = textResult.parse(
          await running.client.callTool({
            name: 'search_mentions',
            arguments: { query: 'charged' },
          }),
        );
        expect(ownResult.isError).not.toBe(true);
        expect(ownResult.content[0]?.text).toContain(ownMention);
        for (const [name, args] of [
          ['search_mentions', { query: 'charged', project: foreign.id }],
          ['get_brief', { date: '2026-10-14', project: foreign.id }],
          ['list_leads', { project: foreign.id }],
          ['mark_handled', { id: foreignMention }],
          ['create_linear_issue_from_mention', { mention_id: foreignMention }],
        ] as const) {
          const result = textResult.parse(
            await running.client.callTool({ name, arguments: args }),
          );
          expect(result.isError).toBe(true);
          const text = result.content.map((part) => part.text).join('');
          for (const hidden of [
            foreign.id,
            foreignMention,
            foreign.name,
            'invented foreign stdio content',
          ]) {
            expect(text).not.toContain(hidden);
          }
        }
        const [stored] = await db
          .select()
          .from(schema.mentions)
          .where(eq(schema.mentions.id, foreignMention));
        expect(stored?.handled).toBe(false);
        expect(await db.select().from(schema.deliveries)).toEqual([]);
        expect(running.errors).toEqual([]);
        expect(running.diagnostics()).not.toContain(token);
        expect(running.diagnostics()).not.toContain(
          'invented foreign stdio content',
        );
      } finally {
        await running.client.close();
        await running.transport.close();
        stdioTransports.delete(running.transport);
        await rm(dir, { recursive: true, force: true });
      }
    },
    STDIO_CASE_MS,
  );

  it.each(['missing', 'wrong', 'permissions'] as const)(
    'refuses %s token credentials without any global fallback',
    async (kind) => {
      const dir = await mkdtemp(join(tmpdir(), 'openlisten-mcp-stdio-'));
      const infra = join(dir, 'infra');
      const tokenFile = join(dir, 'token');
      await writeFile(
        infra,
        `DATABASE_URL=${testDb.url}\nREDIS_URL=${config.REDIS_URL}\n`,
        { mode: 0o600 },
      );
      await writeFile(
        tokenFile,
        kind === 'wrong' ? `olt_${'x'.repeat(43)}` : token,
        { mode: 0o600 },
      );
      if (kind === 'permissions') await chmod(tokenFile, 0o644);
      const running = launch(
        kind === 'missing' ? [] : ['--token-file', tokenFile],
        infra,
      );
      try {
        await expect(
          running.client.connect(running.transport, {
            timeout: CHILD_TIMEOUT_MS,
          }),
        ).rejects.toThrow();
        expect(running.diagnostics()).toContain('MCP startup refused');
        expect(running.diagnostics()).not.toContain(token);
        expect(running.diagnostics()).not.toContain(
          'invented-retired-global-token-never-authorizes',
        );
      } finally {
        await running.transport.close();
        stdioTransports.delete(running.transport);
        await rm(dir, { recursive: true, force: true });
      }
    },
    STDIO_CASE_MS,
  );
});

describe('last-used metadata is separate from authority', () => {
  it('keeps authorization live when a metadata update fails and never logs credential or query text', async () => {
    await project();
    const lines: string[] = [];
    const logger = createLogger({
      name: 'metadata-test',
      destination: {
        write: (line) => {
          lines.push(line);
        },
      },
    });
    const authenticateToken = createMcpAuthenticator(
      { db, redis, env, now: () => now, namespace: 'test:mcp' },
      logger,
    );
    await db.execute(
      sql`create function refuse_mcp_touch() returns trigger language plpgsql as $$ begin raise exception 'invented sensitive query sentinel'; end $$`,
    );
    await db.execute(
      sql`create trigger refuse_mcp_touch before update of last_used_at on mcp_tokens for each row execute function refuse_mcp_touch()`,
    );
    try {
      expect(
        (
          await call(
            'search_mentions',
            { query: 'charged' },
            {
              authenticate: (transaction) =>
                authenticateToken(token, transaction),
            },
          )
        ).isError,
      ).toBe(false);
      expect(lines.join('')).toContain('last-used metadata');
      expect(lines.join('')).not.toContain('invented sensitive query sentinel');
      expect(lines.join('')).not.toContain(token);
      await db.update(schema.mcpTokens).set({ revokedAt: now });
      expect(
        (
          await call(
            'search_mentions',
            { query: 'charged' },
            {
              authenticate: (transaction) =>
                authenticateToken(token, transaction),
            },
          )
        ).isError,
      ).toBe(true);
    } finally {
      await db.execute(sql`drop trigger refuse_mcp_touch on mcp_tokens`);
      await db.execute(sql`drop function refuse_mcp_touch()`);
    }
  });
});

describe('MCP entry-point cleanup and retirement notices', () => {
  it.each(['stdio', 'http'] as const)(
    'warns about file-based retired keys and cleans up the %s process',
    async (mode) => {
      const dir = await mkdtemp(join(tmpdir(), 'openlisten-mcp-eof-'));
      const root = fileURLToPath(new URL('../../../', import.meta.url));
      const infra = join(dir, 'infra');
      const tokenFile = join(dir, 'token');
      const probe = createProbeServer();
      await new Promise<void>((resolve) =>
        probe.listen(0, '127.0.0.1', resolve),
      );
      const { port } = z.object({ port: z.number() }).parse(probe.address());
      await new Promise<void>((resolve, reject) =>
        probe.close((error) => {
          if (error === undefined) resolve();
          else reject(error);
        }),
      );
      await writeFile(
        infra,
        `DATABASE_URL=${testDb.url}\nREDIS_URL=${config.REDIS_URL}\nMCP_PORT=${String(port)}\nMCP_BEARER_TOKEN=invented-file-retired-token\n`,
        { mode: 0o600 },
      );
      await writeFile(tokenFile, token, { mode: 0o600 });
      const child = spawn(
        process.execPath,
        [
          '--import',
          'tsx',
          '--import',
          join(root, 'packages/core/__tests__/egress/egressSetup.ts'),
          '--import',
          join(root, 'packages/core/__tests__/process/denyRepositoryEnv.ts'),
          join(root, `packages/mcp/src/${mode}.ts`),
          '--infra-env',
          infra,
          ...(mode === 'stdio' ? ['--token-file', tokenFile] : []),
        ],
        {
          cwd: root,
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            DATABASE_URL: testDb.url,
            REDIS_URL: config.REDIS_URL,
          },
        },
      );
      const closed = new Promise<void>((resolve) => {
        child.once('close', () => {
          resolve();
        });
      });
      rawChildren.set(child, closed);
      let diagnostics = '';
      child.stderr.on('data', (chunk: Buffer) => {
        diagnostics += chunk.toString();
        if (
          diagnostics.includes(
            mode === 'stdio'
              ? 'MCP server ready on stdio'
              : 'MCP server ready over HTTP',
          )
        ) {
          if (mode === 'stdio') child.stdin.end();
          else child.kill('SIGTERM');
        }
      });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
      }, PROCESS_KILL_MS);
      try {
        const code = await new Promise<number | null>((resolve, reject) => {
          child.once('error', reject);
          child.once('exit', resolve);
        });
        expect(code, diagnostics).toBe(0);
        expect(diagnostics).toContain(
          mode === 'stdio'
            ? 'MCP server ready on stdio'
            : 'MCP server ready over HTTP',
        );
        expect(diagnostics).not.toContain('invented-file-retired-token');
        expect(diagnostics).not.toContain(token);
        await closed;
        rawChildren.delete(child);
      } finally {
        clearTimeout(timer);
        if (rawChildren.has(child)) {
          child.kill('SIGKILL');
          await closed;
          rawChildren.delete(child);
        }
        await rm(dir, { recursive: true, force: true });
      }
    },
    PROCESS_TIMEOUT_MS,
  );
});
