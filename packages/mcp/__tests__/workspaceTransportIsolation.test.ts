import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  createDb,
  createLogger,
  createMcpTokens,
  createRedis,
  loadBootstrapConfig,
  runMigrations,
  schema,
  type Db,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
  testPasswordHasher,
} from '@openlisten/core/testing';
import {
  addRoute,
  connectedLinearTransport,
  refreshLinearGrant,
} from '@openlisten/outputs';
import { and, eq } from 'drizzle-orm';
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
import { z } from 'zod';

import { MCP_PATH } from '../src/constants.ts';
import { createHttpServer } from '../src/http/createHttpServer.ts';
import type { McpDeps } from '../src/types.ts';

const key = randomBytes(32).toString('base64');
const env = { ...testEnv(), ENCRYPTION_KEY: key };
const config = loadBootstrapConfig(env);
const redis = createRedis(config.REDIS_URL);
const namespace = `test:mcp-isolation:${randomUUID()}`;
const now = new Date('2026-10-14T23:30:00Z');
const DATE = '2026-10-14';
const mockCreateLinearIssue = vi.fn<McpDeps['createLinearIssue']>();
const textResult = z.object({
  isError: z.boolean().optional(),
  content: z.array(z.object({ type: z.literal('text'), text: z.string() })),
});

interface Side {
  workspace: string;
  token: string;
  tokenId: string;
  project: string;
  mention: string;
  content: string;
}

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;
let dispose = () => Promise.resolve();
let person: string;
let a: Side;
let b: Side;
const clients: Client[] = [];
let close = () => Promise.resolve();
let url: URL;

const credential = () => `olt_${randomBytes(32).toString('base64url')}`;

async function side(name: string, role: 'owner' | 'admin'): Promise<Side> {
  const workspace = randomUUID();
  await db.insert(schema.workspaces).values({ id: workspace, name });
  await db
    .insert(schema.memberships)
    .values({ userId: person, workspaceId: workspace, role });
  const token = credential();
  const [saved] = await db
    .insert(schema.mcpTokens)
    .values({
      workspaceId: workspace,
      createdBy: person,
      name: `${name} client`,
      tokenDigest: createHash('sha256').update(token).digest('hex'),
      scopes: ['read', 'triage', 'linear-write'],
      expiresAt: new Date(Math.max(Date.now(), now.getTime()) + 86_400_000),
    })
    .returning({ id: schema.mcpTokens.id });
  const [project] = await db
    .insert(schema.projects)
    .values({
      workspaceId: workspace,
      name: `${name} project`,
      description: 'payments app',
    })
    .returning({ id: schema.projects.id });
  if (saved === undefined || project === undefined)
    throw new Error('fixture missing');
  const content = `invented ${name} charged content`;
  const [mention] = await db
    .insert(schema.mentions)
    .values({
      projectId: project.id,
      sourceType: 'x',
      externalId: randomUUID(),
      url: `https://x.com/i/web/status/${randomUUID()}`,
      text: content,
      createdAt: new Date('2026-10-14T10:00:00Z'),
      contentHash: randomUUID(),
      label: 'lead',
      parentLabel: 'lead',
      sentiment: 'positive',
      relevance: 90,
    })
    .returning({ id: schema.mentions.id });
  if (mention === undefined) throw new Error('fixture missing');
  await db.insert(schema.briefs).values({
    projectId: project.id,
    date: DATE,
    body: `${name} brief body`,
    data: {},
  });
  await db.transaction((tx) =>
    addRoute(tx, key, {
      projectId: project.id,
      name: `${name} Linear`,
      match: {},
      output: {
        kind: 'linear',
        apiKey: `invented-${name}-linear-key`,
        teamId: `team-${name}`,
      },
    }),
  );
  return {
    workspace,
    token,
    tokenId: saved.id,
    project: project.id,
    mention: mention.id,
    content,
  };
}

async function connect(token: string) {
  const client = new Client({ name: 'isolation-test', version: '0' });
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  clients.push(client);
  await client.connect(transport);
  const sessionId = z.uuid().parse(transport.sessionId);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = textResult.parse(
      await client.callTool({ name, arguments: args }),
    );
    return {
      isError: result.isError === true,
      text: result.content.map((part) => part.text).join(''),
    };
  };
  return { call, sessionId };
}

function raw(method: string, token: string, sessionId: string) {
  return fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      'mcp-session-id': sessionId,
      'mcp-protocol-version': '2025-06-18',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    ...(method === 'POST'
      ? {
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 9,
            method: 'tools/call',
            params: {
              name: 'search_mentions',
              arguments: { query: 'charged' },
            },
          }),
        }
      : {}),
  });
}

function hidden(target: Side) {
  return [target.workspace, target.project, target.mention, target.content];
}

async function mentionRow(id: string) {
  const [row] = await db
    .select()
    .from(schema.mentions)
    .where(eq(schema.mentions.id, id));
  return row;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  dispose = testDb.drop;
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  dispose = async () => {
    try {
      await db.$client.end();
    } finally {
      await testDb.drop();
    }
  };
});

beforeEach(async () => {
  await db.delete(schema.projects);
  await db.delete(schema.mcpTokens);
  await db.delete(schema.memberships);
  await db.delete(schema.users);
  person = randomUUID();
  await db.insert(schema.users).values({
    id: person,
    email: `${person}@example.test`,
    passwordHash: 'invented-unused-hash',
    passwordChangedAt: now,
    superAdmin: false,
  });
  a = await side('Alpha', 'owner');
  b = await side('Bravo', 'admin');
  await initializeSettings(db, env);
  mockCreateLinearIssue.mockReset();
  mockCreateLinearIssue.mockResolvedValue({
    created: true,
    issueUrl: 'https://linear.app/team/issue/ENG-1',
  });
  const tokens = createMcpTokens({
    passwords: testPasswordHasher(),
    db,
    redis,
    env,
    now: () => now,
    namespace,
  });
  const server = createHttpServer({
    db,
    config,
    env,
    logger: createLogger({ name: 'test', level: 'silent' }),
    createLinearIssue: mockCreateLinearIssue,
    connectedLinearTransport,
    refreshLinearGrant,
    now: () => now,
    resolveToken: (token, transaction) => tokens.resolve(token, transaction),
  });
  close = () =>
    new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  url = new URL(`http://127.0.0.1:${String(port)}${MCP_PATH}`);
});

afterEach(async () => {
  try {
    await Promise.allSettled(clients.map((client) => client.close()));
    clients.length = 0;
  } finally {
    await close();
  }
});

afterAll(async () => {
  try {
    const keys = await redis.keys(`${namespace}:*`);
    if (keys.length > 0) await redis.del(...keys);
    await redis.quit();
  } finally {
    await dispose();
  }
});

describe('MCP HTTP sessions across two workspaces of one person', () => {
  it("refuses B's credential on A's session for POST, GET and DELETE, and each session serves only its own workspace", async () => {
    const alpha = await connect(a.token);
    for (const method of ['POST', 'GET', 'DELETE']) {
      const response = await raw(method, b.token, alpha.sessionId);
      expect(response.status).toBe(404);
      const body = await response.text();
      for (const value of hidden(a)) expect(body).not.toContain(value);
    }
    const own = await alpha.call('search_mentions', { query: 'charged' });
    expect(own.isError).toBe(false);
    expect(own.text).toContain(a.mention);
    for (const value of hidden(b)) expect(own.text).not.toContain(value);

    const bravo = await connect(b.token);
    for (const [tool, args] of [
      ['search_mentions', { query: 'charged' }],
      ['list_leads', {}],
      ['get_brief', { date: DATE }],
    ] as const) {
      const result = await bravo.call(tool, args);
      expect(result.isError).toBe(false);
      expect(result.text).toMatch(new RegExp(`${b.mention}|Bravo brief body`));
      for (const value of hidden(a)) expect(result.text).not.toContain(value);
    }
  });

  it('answers foreign and absent targets alike, with no data, state change or Linear call, while own targets work', async () => {
    const alpha = await connect(a.token);
    const absent = randomUUID();
    for (const [tool, foreignId, target] of [
      [
        'search_mentions',
        b.project,
        (id: string) => ({ query: 'charged', project: id }),
      ],
      ['list_leads', b.project, (id: string) => ({ project: id })],
      ['get_brief', b.project, (id: string) => ({ date: DATE, project: id })],
      ['mark_handled', b.mention, (id: string) => ({ id })],
      [
        'create_linear_issue_from_mention',
        b.mention,
        (id: string) => ({ mention_id: id }),
      ],
    ] as const) {
      const foreign = await alpha.call(tool, target(foreignId));
      const missing = await alpha.call(tool, target(absent));
      expect(foreign.isError).toBe(true);
      expect(missing.isError).toBe(true);
      expect(foreign.text.replaceAll(foreignId, absent)).toBe(missing.text);
      for (const value of hidden(b)) expect(foreign.text).not.toContain(value);
    }
    expect((await mentionRow(b.mention))?.handled).toBe(false);
    expect(await db.select().from(schema.deliveries)).toEqual([]);
    expect(mockCreateLinearIssue).not.toHaveBeenCalled();

    expect((await alpha.call('mark_handled', { id: a.mention })).isError).toBe(
      false,
    );
    expect(
      (
        await alpha.call('create_linear_issue_from_mention', {
          mention_id: a.mention,
        })
      ).isError,
    ).toBe(false);
    expect(
      mockCreateLinearIssue.mock.calls.map(([output, request]) => [
        output.teamId,
        request.project.id,
      ]),
    ).toEqual([['team-Alpha', a.project]]);
    expect((await mentionRow(a.mention))?.handled).toBe(true);
    expect((await mentionRow(b.mention))?.handled).toBe(false);
  });

  it.each(['revoked', 'demoted', 'removed'] as const)(
    "applies A's %s authority on its next request and leaves B's session and data alone",
    async (change) => {
      const alpha = await connect(a.token);
      const bravo = await connect(b.token);
      expect(
        (await alpha.call('search_mentions', { query: 'charged' })).isError,
      ).toBe(false);

      if (change === 'revoked')
        await db
          .update(schema.mcpTokens)
          .set({ revokedAt: now })
          .where(eq(schema.mcpTokens.id, a.tokenId));
      const ownMembership = and(
        eq(schema.memberships.userId, person),
        eq(schema.memberships.workspaceId, a.workspace),
      );
      if (change === 'demoted')
        await db
          .update(schema.memberships)
          .set({ role: 'member' })
          .where(ownMembership);
      if (change === 'removed')
        await db.delete(schema.memberships).where(ownMembership);

      if (change === 'demoted') {
        expect(
          (await alpha.call('search_mentions', { query: 'charged' })).isError,
        ).toBe(false);
        expect(
          (
            await alpha.call('create_linear_issue_from_mention', {
              mention_id: a.mention,
            })
          ).isError,
        ).toBe(true);
        expect(
          (await alpha.call('mark_handled', { id: a.mention })).isError,
        ).toBe(false);
      } else {
        expect((await raw('POST', a.token, alpha.sessionId)).status).toBe(401);
      }
      expect(mockCreateLinearIssue).not.toHaveBeenCalled();
      expect((await mentionRow(b.mention))?.handled).toBe(false);

      const read = await bravo.call('search_mentions', { query: 'charged' });
      expect(read.isError).toBe(false);
      expect(read.text).toContain(b.mention);
      expect(
        (
          await bravo.call('create_linear_issue_from_mention', {
            mention_id: b.mention,
          })
        ).isError,
      ).toBe(false);
      expect(
        mockCreateLinearIssue.mock.calls.map(
          ([, request]) => request.project.id,
        ),
      ).toEqual([b.project]);
      const [tokenB] = await db
        .select()
        .from(schema.mcpTokens)
        .where(eq(schema.mcpTokens.id, b.tokenId));
      expect(tokenB?.revokedAt).toBeNull();
    },
  );
});
