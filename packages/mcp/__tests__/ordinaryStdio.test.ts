import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  createAccounts,
  createDb,
  createMcpTokens,
  createRedis,
  issueMcpTokenSchema,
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
  testPasswordHasher,
} from '@openlisten/core/testing';
import { and, eq } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { z } from 'zod';

import {
  CHILD_TIMEOUT_MS,
  PROCESS_TEST_TIMEOUT_MS,
} from '../../core/__tests__/process/ownedProcess.ts';
import { MCP_AUTH_REFUSED } from '../src/constants.ts';

vi.setConfig({ testTimeout: PROCESS_TEST_TIMEOUT_MS });

const CASE_TIMEOUT_MS = 3 * CHILD_TIMEOUT_MS;
const SESSION_TTL_MS = 86_400_000;
const PASSWORD = 'invented-ordinary-mcp-password';
const UNCLASSIFIED = 'This mention has not been classified yet';

const key = randomBytes(32).toString('base64');
const env = { ...testEnv(), ENCRYPTION_KEY: key };
const config = loadBootstrapConfig(env);
const namespace = `test:ordinary-stdio:${randomUUID()}`;
const redis = createRedis(config.REDIS_URL);
const root = fileURLToPath(new URL('../../../', import.meta.url));
const textResult = z.object({
  isError: z.boolean().optional(),
  content: z.array(z.object({ type: z.literal('text'), text: z.string() })),
});
let testDb: TestDatabase;
let db: Db;
let passwordHash: string;
let tokens: ReturnType<typeof createMcpTokens>;
let accounts: ReturnType<typeof createAccounts>;
const transports = new Set<StdioClientTransport>();
const dirs = new Set<string>();
const disposers: (() => Promise<unknown>)[] = [];

async function settleInOrder(tasks: (() => Promise<unknown>)[]) {
  const failures: unknown[] = [];
  for (const task of tasks) {
    try {
      await task();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0)
    throw new AggregateError(failures, 'Test cleanup failed');
}

beforeAll(async () => {
  disposers.push(() => redis.quit());
  disposers.push(async () => {
    const keys = await redis.keys(`${namespace}:*`);
    if (keys.length > 0) await redis.del(...keys);
  });
  testDb = await createTestDatabase();
  disposers.push(() => testDb.drop());
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  disposers.push(() => db.$client.end());
  await initializeSettings(db, env);
  passwordHash = await testPasswordHasher().hash(PASSWORD);
  const now = () => new Date();
  accounts = createAccounts({
    passwords: testPasswordHasher(),
    db,
    redis,
    now,
    namespace,
  });
  tokens = createMcpTokens({
    passwords: testPasswordHasher(),
    db,
    redis,
    now,
    namespace,
    env,
  });
});

afterEach(async () => {
  const owned = [
    ...[...transports].map((transport) => () => transport.close()),
    ...[...dirs].map((dir) => () => rm(dir, { recursive: true, force: true })),
  ];
  transports.clear();
  dirs.clear();
  await settleInOrder(owned);
});

afterAll(() => settleInOrder(disposers.reverse()));

async function workspace(name: string) {
  const id = randomUUID();
  await db.insert(schema.workspaces).values({ id, name });
  const [project] = await db
    .insert(schema.projects)
    .values({ workspaceId: id, name: `${name} project`, description: 'app' })
    .returning({ id: schema.projects.id });
  if (project === undefined) throw new Error('no project');
  const [mention] = await db
    .insert(schema.mentions)
    .values({
      projectId: project.id,
      sourceType: 'x',
      externalId: randomUUID(),
      url: `https://x.com/i/web/status/${randomUUID()}`,
      text: `${name} charged me twice`,
      createdAt: new Date(),
      contentHash: randomUUID(),
    })
    .returning({ id: schema.mentions.id });
  if (mention === undefined) throw new Error('no mention');
  return { id, projectId: project.id, mentionId: mention.id, name };
}

async function member(workspaceId: string, role: 'owner' | 'admin') {
  const userId = randomUUID();
  await db.insert(schema.users).values({
    id: userId,
    email: `${userId}@example.test`,
    passwordHash,
    passwordChangedAt: new Date(),
    superAdmin: false,
  });
  await db.insert(schema.memberships).values({ userId, workspaceId, role });
  const session = randomBytes(32).toString('base64url');
  await db.insert(schema.sessions).values({
    tokenDigest: createHash('sha256').update(session).digest('hex'),
    userId,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  return { userId, session };
}

async function issue(workspaceId: string, session: string) {
  const proof = await accounts.proveStepUp(session, PASSWORD);
  const outcome = await tokens.issue(
    session,
    issueMcpTokenSchema.parse({
      workspaceId,
      name: 'Invented ordinary client',
      scopes: ['read', 'triage', 'linear-write'],
    }),
    proof,
  );
  expect(outcome.status).toBe('issued');
  if (outcome.status !== 'issued') throw new Error('not issued');
  return { token: outcome.token, tokenId: outcome.metadata.id };
}

async function launch(token: string) {
  const dir = await mkdtemp(join(tmpdir(), 'openlisten-ordinary-stdio-'));
  dirs.add(dir);
  const infra = join(dir, 'infra');
  const tokenFile = join(dir, 'token');
  await writeFile(
    infra,
    `DATABASE_URL=${testDb.url}\nREDIS_URL=${config.REDIS_URL}\nENCRYPTION_KEY=${key}\n`,
    { mode: 0o600 },
  );
  await writeFile(tokenFile, `${token}\n`, { mode: 0o600 });
  const transport = new StdioClientTransport({
    command: 'pnpm',
    args: [
      '--silent',
      '--dir',
      root,
      'mcp:stdio',
      '--infra-env',
      infra,
      '--token-file',
      tokenFile,
    ],
    cwd: root,
    env: {
      DATABASE_URL: testDb.url,
      REDIS_URL: config.REDIS_URL,
      NODE_OPTIONS: `--import ${join(root, 'node_modules/tsx/dist/loader.mjs')} --import ${join(root, 'packages/core/__tests__/egress/egressSetup.ts')} --import ${join(root, 'packages/core/__tests__/process/denyRepositoryEnv.ts')}`,
    },
    stderr: 'pipe',
  });
  transports.add(transport);
  let diagnostics = '';
  transport.stderr?.on('data', (chunk: Buffer) => {
    diagnostics += chunk.toString();
  });
  const client = new Client({ name: 'ordinary-stdio-test', version: '0' });
  const errors: Error[] = [];
  client.onerror = (error) => errors.push(error);
  await client.connect(transport, { timeout: CHILD_TIMEOUT_MS });
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = textResult.parse(
      await client.callTool({ name, arguments: args }),
    );
    return {
      isError: result.isError === true,
      text: result.content.map((part) => part.text).join(''),
    };
  };
  return { call, errors, diagnostics: () => diagnostics };
}

describe('test cleanup', () => {
  it('attempts every owned cleanup in order and then reports each failure', async () => {
    const attempted: string[] = [];
    const failure = new Error('invented cleanup failure');
    const outcome = await settleInOrder([
      () => {
        attempted.push('first');
        return Promise.reject(failure);
      },
      () => {
        attempted.push('second');
        return Promise.resolve();
      },
    ]).then(
      () => null,
      (error: unknown) => error,
    );
    expect(attempted).toEqual(['first', 'second']);
    expect(outcome).toBeInstanceOf(AggregateError);
    expect((outcome as AggregateError).errors).toEqual([failure]);
  });
});

describe('ordinary-user MCP tokens through the stdio process', () => {
  it.each(['revoked', 'removed', 'demoted'] as const)(
    'serves its own workspace, refuses foreign targets like absent ones, and follows a %s creator live while a peer keeps working',
    async (change) => {
      const own = await workspace('Northwind');
      const foreign = await workspace('Southwind');
      const creator = await member(own.id, 'admin');
      const peer = await member(own.id, 'owner');
      const credential = await issue(own.id, creator.session);
      const peerCredential = await issue(own.id, peer.session);
      const child = await launch(credential.token);
      const peerChild = await launch(peerCredential.token);

      const before = await child.call('search_mentions', {
        query: 'charged',
        project: own.projectId,
      });
      expect(before.isError).toBe(false);
      expect(before.text).toContain(own.mentionId);
      expect(before.text).not.toContain(foreign.mentionId);

      const absent = randomUUID();
      const foreignAnswer = await child.call('search_mentions', {
        query: 'charged',
        project: foreign.projectId,
      });
      const absentAnswer = await child.call('search_mentions', {
        query: 'charged',
        project: absent,
      });
      expect(foreignAnswer.isError).toBe(true);
      expect(foreignAnswer.text.replaceAll(foreign.projectId, '<id>')).toBe(
        absentAnswer.text.replaceAll(absent, '<id>'),
      );
      expect(foreignAnswer.text).not.toContain(foreign.name);

      const writable = await child.call('create_linear_issue_from_mention', {
        mention_id: own.mentionId,
      });
      expect(writable.isError).toBe(true);
      expect(writable.text).toContain(UNCLASSIFIED);
      expect(writable.text).not.toContain(MCP_AUTH_REFUSED);

      if (change === 'revoked')
        expect(
          await tokens.revoke(creator.session, {
            workspaceId: own.id,
            tokenId: credential.tokenId,
          }),
        ).toBe('ok');
      if (change === 'removed')
        await db
          .delete(schema.memberships)
          .where(
            and(
              eq(schema.memberships.userId, creator.userId),
              eq(schema.memberships.workspaceId, own.id),
            ),
          );
      if (change === 'demoted')
        await db
          .update(schema.memberships)
          .set({ role: 'member' })
          .where(
            and(
              eq(schema.memberships.userId, creator.userId),
              eq(schema.memberships.workspaceId, own.id),
            ),
          );

      const read = await child.call('search_mentions', {
        query: 'charged',
        project: own.projectId,
      });
      if (change === 'demoted') {
        expect(read.isError).toBe(false);
        expect(read.text).toContain(own.mentionId);
        const write = await child.call('create_linear_issue_from_mention', {
          mention_id: own.mentionId,
        });
        expect(write.isError).toBe(true);
        expect(write.text).toContain(MCP_AUTH_REFUSED);
      } else {
        expect(read.isError).toBe(true);
        expect(read.text).toContain(MCP_AUTH_REFUSED);
      }

      const peerRead = await peerChild.call('search_mentions', {
        query: 'charged',
        project: own.projectId,
      });
      expect(peerRead.isError).toBe(false);
      expect(peerRead.text).toContain(own.mentionId);

      for (const running of [child, peerChild]) {
        expect(running.errors).toEqual([]);
        for (const secret of [credential.token, peerCredential.token, key])
          expect(running.diagnostics()).not.toContain(secret);
      }
    },
    CASE_TIMEOUT_MS,
  );
});
