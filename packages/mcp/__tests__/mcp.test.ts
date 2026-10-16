import { randomBytes, randomUUID } from 'node:crypto';
import { connect as connectSocket } from 'node:net';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createLogger,
  loadBootstrapConfig,
  runMigrations,
  schema,
  writeSettings,
  type Db,
  type OutboundFetch,
  type OutboundPurpose,
  type TestDatabase,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { addRoute, type LinearOutputConfig } from '@openlisten/outputs';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { MCP_PATH, UNTRUSTED_NOTE } from '../src/constants.ts';
import { createHttpServer } from '../src/http/createHttpServer.ts';
import { createMcpServer } from '../src/server/createMcpServer.ts';
import type { McpDeps } from '../src/types.ts';

const key = randomBytes(32).toString('base64');
const token = randomBytes(32).toString('hex');
const now = new Date('2026-10-14T23:30:00Z');
const env = { ...testEnv(), ENCRYPTION_KEY: key };
const config = loadBootstrapConfig(env);
const mockCreateLinearIssue = vi.fn<McpDeps['createLinearIssue']>();
const { mockWorkspaceFetch } = vi.hoisted(() => ({
  mockWorkspaceFetch:
    vi.fn<(workspaceId: string, purpose: OutboundPurpose) => OutboundFetch>(),
}));
vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation(actual.workspaceFetch);
  return { ...actual, workspaceFetch: mockWorkspaceFetch };
});
let testDb: TestDatabase;
let db: Db;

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
  await db.$client.end();
  await testDb.drop();
});

beforeEach(async () => {
  await db.delete(schema.projects);
  mockCreateLinearIssue.mockReset();
  mockCreateLinearIssue.mockResolvedValue({
    created: true,
    issueUrl: 'https://linear.app/team/issue/ENG-1',
  });
});

function deps(overrides: Partial<McpDeps> = {}): McpDeps {
  return {
    db,
    config,
    env,
    logger: createLogger({ name: 'test', level: 'silent' }),
    createLinearIssue: mockCreateLinearIssue,
    now: () => now,
    ...overrides,
  };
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

async function project(name = 'Zuripay') {
  const [row] = await db
    .insert(schema.projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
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
    expect(byName.get('search_mentions')?.inputSchema.required).toEqual([
      'query',
    ]);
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
    expect(
      ids((await call('search_mentions', { query: 'charged' })).json()),
    ).toHaveLength(1);
    await project('Other');
    const ambiguous = await call('search_mentions', { query: 'charged' });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.text).toContain('Zuripay');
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
    await zuripay.mention({ text: 'unrelated praise' });
    expect(
      ids((await call('search_mentions', { query: 'charged' })).json()).sort(),
    ).toEqual([pack, hn, old].sort());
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
  it("defaults to today's date in the brief time zone", async () => {
    const zuripay = await project();
    await db.insert(schema.briefs).values({
      projectId: zuripay.id,
      date: '2026-10-15',
      body: 'Brief body https://x.com/1',
      data: {},
    });
    expect((await call('get_brief', {})).json()).toMatchObject({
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

describe('before the settings import', () => {
  it('still reads a dated brief but refuses writes and undated briefs', async () => {
    const fresh = await createTestDatabase();
    await runMigrations(fresh.url);
    const freshDb = createDb(fresh.url);
    try {
      const [row] = await freshDb
        .insert(schema.projects)
        .values({
          workspaceId: DEFAULT_WORKSPACE_ID,
          name: 'Zuripay',
          description: 'payments app',
        })
        .returning({ id: schema.projects.id });
      if (row === undefined) throw new Error('no project');
      const [mention] = await freshDb
        .insert(schema.mentions)
        .values({
          projectId: row.id,
          sourceType: 'hn',
          externalId: 'pre-import',
          url: 'https://news.ycombinator.com/item?id=1',
          text: 'Invented post',
          createdAt: now,
          contentHash: 'pre-import',
        })
        .returning({ id: schema.mentions.id });
      if (mention === undefined) throw new Error('no mention');
      const options = { db: freshDb };
      expect(
        (await call('get_brief', { date: '2026-10-13' }, options)).json(),
      ).toMatchObject({ found: false });
      const undated = await call('get_brief', {}, options);
      expect(undated.isError).toBe(true);
      expect(undated.text).toContain('pnpm settings:import');
      const handled = await call('mark_handled', { id: mention.id }, options);
      expect(handled.isError).toBe(true);
      const [stored] = await freshDb
        .select({ handled: schema.mentions.handled })
        .from(schema.mentions);
      expect(stored?.handled).toBe(false);
    } finally {
      await freshDb.$client.end();
      await fresh.drop();
    }
  });
});

describe('with invalid operator settings', () => {
  it('refuses mark_handled and leaves the mention unhandled', async () => {
    const zuripay = await project();
    const id = await zuripay.mention({});
    const [instance] = await db.select().from(schema.instanceSettings);
    if (instance === undefined) throw new Error('instance settings missing');
    await db.update(schema.instanceSettings).set({ value: '{"values":7}' });
    try {
      const result = await call('mark_handled', { id, project: 'Zuripay' });
      expect(result.isError).toBe(true);
      const [stored] = await db
        .select({ handled: schema.mentions.handled })
        .from(schema.mentions)
        .where(eq(schema.mentions.id, id));
      expect(stored?.handled).toBe(false);
    } finally {
      await db.update(schema.instanceSettings).set({ value: instance.value });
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
    await addRoute(db, key, {
      projectId: zuripay.id,
      match: {},
      output: linear('team-a'),
    });
    await addRoute(db, key, {
      projectId: zuripay.id,
      match: {},
      output: linear('team-b'),
    });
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
      ([output]): LinearOutputConfig => output,
    );
    expect(used).toEqual([linear('team-a'), linear('team-b')]);
    const [firstCall] = mockCreateLinearIssue.mock.calls;
    if (firstCall === undefined) throw new Error('no Linear call');
    expect(firstCall[1].mention.id).toBe(mention);
    const built = mockWorkspaceFetch.mock.calls.flatMap(
      ([workspaceId, purpose], index) =>
        mockWorkspaceFetch.mock.results[index]?.value === firstCall[2].fetch
          ? [`${workspaceId}:${purpose}`]
          : [],
    );
    expect(built).toEqual([`${DEFAULT_WORKSPACE_ID}:credentialed`]);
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
    await addRoute(db, key, {
      projectId: zuripay.id,
      match: {},
      output: linear('team-a'),
    });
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
    await addRoute(db, key, {
      projectId: zuripay.id,
      match: {},
      output: linear('team-a'),
    });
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
});

describe('HTTP transport', () => {
  async function serve() {
    const server = createHttpServer(deps(), token);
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
});
