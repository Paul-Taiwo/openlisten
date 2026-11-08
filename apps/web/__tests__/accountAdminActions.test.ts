import { randomBytes, randomUUID } from 'node:crypto';

import {
  ACCOUNT_SESSION_MS,
  SETTINGS_ROW_ID,
  createAccountAdmin,
  createAccounts,
  createDb,
  createLogger,
  createMcpTokens,
  DEFAULT_WORKSPACE_ID,
  MCP_TOKEN_ENCODED_LENGTH,
  createRedis,
  loadBootstrapConfig,
  runMigrations,
  schema,
  type DbTransaction,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testPasswordHasher,
} from '@openlisten/core/testing';
import { eq, sql } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { accountDigest } from '../../../packages/core/src/accounts/accountDigest.ts';
import { resetAccountAction } from '../lib/admin/actions/resetAccountAction.ts';
import { getAdminAccounts } from '../lib/admin/queries/getAdminAccounts.ts';
import { setSuperAdminAction } from '../lib/admin/actions/setSuperAdminAction.ts';
import { unlockAccountAction } from '../lib/admin/actions/unlockAccountAction.ts';
import { requireActor } from '../lib/auth/requireActor.ts';
import { SESSION_COOKIE } from '../lib/constants.ts';

const {
  mockDb,
  mockAccounts,
  mockAdmin,
  mockConfig,
  jar,
  requestHeaders,
  lines,
} = vi.hoisted(() => ({
  mockDb: vi.fn(),
  mockAccounts: vi.fn(),
  mockAdmin: vi.fn(),
  mockConfig: vi.fn(),
  jar: new Map<string, string>(),
  requestHeaders: new Headers(),
  lines: [] as string[],
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => {
        const value = jar.get(name);
        return value === undefined ? undefined : { value };
      },
    }),
  headers: () => Promise.resolve(requestHeaders),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockDb }));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverAccountAdmin.ts', () => ({
  serverAccountAdmin: mockAdmin,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () =>
    createLogger({
      name: 'test',
      destination: { write: (line: string) => lines.push(line) },
    }),
}));

const {
  accountMail,
  accountTokens,
  adminSettings,
  securityEvents,
  sessions,
  users,
} = schema;
const config = loadBootstrapConfig();
const redis = createRedis(config.REDIS_URL);
const namespace = `test:account-admin-actions:${randomUUID()}`;
const password = 'invented-super-admin-password';
const appUrl = 'http://localhost:3458';
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let hash: string;
let accounts: ReturnType<typeof createAccounts>;
let admin: ReturnType<typeof createAccountAdmin>;
let actorId: string;
let targetId: string;

async function person(email: string, superAdmin: boolean) {
  const [user] = await db
    .insert(users)
    .values({
      email,
      passwordHash: hash,
      passwordChangedAt: new Date(),
      superAdmin,
    })
    .returning();
  if (user === undefined) throw new Error('No user');
  return user;
}

async function signIn(userId: string) {
  const token = randomBytes(32).toString('base64url');
  await db.insert(sessions).values({
    userId,
    tokenDigest: accountDigest(token),
    expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
  });
  jar.set(SESSION_COOKIE, token);
}

async function setEmail(on: boolean) {
  await db
    .update(adminSettings)
    .set({
      value: JSON.stringify(
        on
          ? {
              email: { host: 'smtp.example.test', port: 587, from: 'a@x.test' },
            }
          : {},
      ),
    })
    .where(eq(adminSettings.id, SETTINGS_ROW_ID));
}

async function writes() {
  return {
    tokens: (await db.select().from(accountTokens)).length,
    mail: (await db.select().from(accountMail)).length,
    audits: (await db.select().from(securityEvents)).length,
  };
}

async function untilWaiting() {
  for (let poll = 0; poll < 100; poll += 1) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where wait_event_type = 'Lock' and datname = current_database()`,
    );
    if (row !== undefined && row.waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('the action never waited on the held lock');
}

async function whileTargetLocked<T>(
  run: () => Promise<T>,
  meanwhile: () => Promise<unknown>,
): Promise<T> {
  let release = (): void => {
    throw new Error('not held');
  };
  let locked = release;
  const released = new Promise<void>((resolve) => {
    release = () => {
      resolve();
    };
  });
  const ready = new Promise<void>((resolve) => {
    locked = () => {
      resolve();
    };
  });
  const holder = db.transaction(async (tx: DbTransaction) => {
    await tx.select().from(users).where(eq(users.id, targetId)).for('update');
    locked();
    await released;
  });
  let action: Promise<T> | null = null;
  let settled: PromiseSettledResult<unknown>[] = [];
  try {
    await ready;
    action = run();
    await untilWaiting();
    await meanwhile();
  } finally {
    release();
    settled = await Promise.allSettled([
      holder,
      ...(action === null ? [] : [action]),
    ]);
  }
  const failed = settled.find((result) => result.status === 'rejected');
  if (failed !== undefined) throw failed.reason;
  return action;
}

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  await initializeSettings(db);
  hash = await testPasswordHasher().hash(password);
  mockDb.mockReturnValue(db);
  accounts = createAccounts({
    passwords: testPasswordHasher(),
    db,
    redis,
    now: () => new Date(),
    namespace,
  });
  admin = createAccountAdmin({ db, redis, now: () => new Date(), namespace });
});

beforeEach(async () => {
  lines.length = 0;
  jar.clear();
  requestHeaders.set('origin', appUrl);
  mockAccounts.mockReturnValue(accounts);
  mockAdmin.mockReturnValue(admin);
  mockConfig.mockReturnValue({
    ...config,
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    APP_URL: appUrl,
    TRUSTED_PROXY: false,
  });
  await db.delete(accountMail);
  await db.delete(securityEvents);
  await db.delete(accountTokens);
  await db.delete(users);
  await setEmail(false);
  actorId = (await person('admin@example.test', true)).id;
  targetId = (await person('member@example.test', false)).id;
  await signIn(actorId);
});

afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

describe('Admin account actions', () => {
  it('refuses a cross-site post, a non-super-admin, a bad target and a wrong password without writing', async () => {
    requestHeaders.set('origin', 'https://elsewhere.test');
    expect(await resetAccountAction(targetId, password)).toEqual({
      status: 'failed',
    });
    expect(await unlockAccountAction(targetId, password)).toBe('failed');
    requestHeaders.set('origin', appUrl);
    expect(await resetAccountAction('not-a-uuid', password)).toEqual({
      status: 'missing',
    });
    expect(await resetAccountAction(targetId, 'wrong-password-123')).toEqual({
      status: 'password',
    });
    expect(await unlockAccountAction(targetId, 'wrong-password-123')).toBe(
      'password',
    );
    await signIn(targetId);
    expect(await resetAccountAction(actorId, password)).toEqual({
      status: 'forbidden',
    });
    expect(await unlockAccountAction(actorId, password)).toBe('forbidden');
    expect(await writes()).toEqual({ tokens: 0, mail: 0, audits: 0 });
  });

  it('creates a link without system email and queues an email with it', async () => {
    const shown = await resetAccountAction(targetId, password);
    expect(shown.status).toBe('link');
    expect(await writes()).toEqual({ tokens: 1, mail: 0, audits: 1 });
    await db.delete(accountTokens);
    await db.delete(securityEvents);
    await setEmail(true);
    expect(await resetAccountAction(targetId, password)).toEqual({
      status: 'sent',
    });
    expect(await writes()).toEqual({ tokens: 0, mail: 1, audits: 1 });
  });

  it('reports only reset mail as the last reset email', async () => {
    const lastMail = async () =>
      (await getAdminAccounts('', targetId, actorId)).selected?.lastMail;
    await db.insert(accountMail).values({
      email: 'member@example.test',
      userId: targetId,
      requestedAt: new Date(Date.now() - 60_000),
      kind: 'verify',
      state: 'pending',
    });
    expect(await lastMail()).toBeNull();
    await db.insert(accountMail).values({
      email: 'member@example.test',
      userId: targetId,
      requestedAt: new Date(Date.now() - 120_000),
      claimedAt: new Date(Date.now() - 120_000),
      finishedAt: new Date(Date.now() - 120_000),
      kind: 'reset',
      state: 'failed',
    });
    expect(await lastMail()).toBe('failed');
  });

  it.each([
    {
      name: 'the admin signs out everywhere',
      change: () =>
        db
          .update(sessions)
          .set({ revokedAt: new Date() })
          .where(eq(sessions.userId, actorId)),
    },
    {
      name: 'the admin’s password changes',
      change: () =>
        db
          .update(users)
          .set({ passwordHash: `${hash}x` })
          .where(eq(users.id, actorId)),
    },
    {
      name: 'the admin loses super admin',
      change: () =>
        db
          .update(users)
          .set({ superAdmin: false })
          .where(eq(users.id, actorId)),
    },
  ])('writes nothing when $name while the action waits', async ({ change }) => {
    expect(
      await whileTargetLocked(
        () => resetAccountAction(targetId, password),
        change,
      ),
    ).toEqual({ status: 'password' });
    expect(await writes()).toEqual({ tokens: 0, mail: 0, audits: 0 });
  });

  it('does not unlock when the admin signs out while the action waits', async () => {
    expect(
      await whileTargetLocked(
        () => unlockAccountAction(targetId, password),
        () =>
          db
            .update(sessions)
            .set({ revokedAt: new Date() })
            .where(eq(sessions.userId, actorId)),
      ),
    ).toBe('password');
    expect(await writes()).toEqual({ tokens: 0, mail: 0, audits: 0 });
  });

  it('rolls back the link and its audit when the link cannot be built', async () => {
    mockConfig.mockReturnValue({
      ...config,
      APP_URL: 'http://openlisten.example',
      TRUSTED_PROXY: false,
    });
    requestHeaders.set('origin', 'http://openlisten.example');
    expect(await resetAccountAction(targetId, password)).toEqual({
      status: 'failed',
    });
    expect(await writes()).toEqual({ tokens: 0, mail: 0, audits: 0 });
    expect(lines).toHaveLength(1);
  });

  it.each([
    { step: 'the password check', breaks: 'accounts' },
    { step: 'the change itself', breaks: 'admin' },
  ])(
    'returns failed and logs nothing sensitive when $step throws',
    async ({ breaks }) => {
      const failure = Object.assign(
        new Error('member@example.test insert into account_tokens failed'),
        {
          cause: {
            query: 'insert into account_tokens',
            digest: 'invented-digest',
          },
        },
      );
      if (breaks === 'accounts')
        mockAccounts.mockReturnValue({
          ...accounts,
          proveStepUp: () => Promise.reject(failure),
        });
      else
        mockAdmin.mockReturnValue({
          ...admin,
          reset: () => Promise.reject(failure),
          unlock: () => Promise.reject(failure),
        });
      expect(await resetAccountAction(targetId, password)).toEqual({
        status: 'failed',
      });
      expect(await unlockAccountAction(targetId, password)).toBe('failed');
      expect(lines).toHaveLength(2);
      for (const secret of [
        'member@example.test',
        'account_tokens',
        'invented-digest',
      ])
        expect(lines.join('')).not.toContain(secret);
      expect(await writes()).toEqual({ tokens: 0, mail: 0, audits: 0 });
    },
  );

  it('needs the removal confirmed on the server, not only in the form', async () => {
    await db
      .update(users)
      .set({ superAdmin: true })
      .where(eq(users.id, targetId));
    expect(
      await setSuperAdminAction(
        { targetId, superAdmin: false, acknowledged: false },
        password,
      ),
    ).toBe('invalid');
    expect(
      await setSuperAdminAction(
        { targetId, superAdmin: false, acknowledged: true, extra: 1 },
        password,
      ),
    ).toBe('invalid');
    expect(await writes()).toEqual({ tokens: 0, mail: 0, audits: 0 });
  });

  it('writes nothing when the admin loses super admin while promoting', async () => {
    expect(
      await whileTargetLocked(
        () =>
          setSuperAdminAction(
            { targetId, superAdmin: true, acknowledged: false },
            password,
          ),
        () =>
          db
            .update(users)
            .set({ superAdmin: false })
            .where(eq(users.id, actorId)),
      ),
    ).toBe('password');
    const [target] = await db
      .select()
      .from(users)
      .where(eq(users.id, targetId));
    expect(target?.superAdmin).toBe(false);
    expect(await writes()).toEqual({ tokens: 0, mail: 0, audits: 0 });
  });

  it('a removed Super admin keeps ordinary login and scoped MCP access', async () => {
    await db
      .update(users)
      .set({ superAdmin: true })
      .where(eq(users.id, targetId));
    const mcp = createMcpTokens({
      passwords: testPasswordHasher(),
      db,
      redis,
      now: () => new Date(),
      namespace,
      env: {},
    });
    await db.insert(schema.memberships).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      userId: targetId,
      role: 'admin',
    });
    const value = `olt_${randomBytes(32).toString('base64url').slice(0, MCP_TOKEN_ENCODED_LENGTH)}`;
    await db.insert(schema.mcpTokens).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      createdBy: targetId,
      name: 'invented',
      tokenDigest: accountDigest(value),
      scopes: ['read'],
      expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
    });
    expect(await mcp.resolve(value)).not.toBeNull();
    expect(
      await setSuperAdminAction(
        { targetId, superAdmin: false, acknowledged: true },
        password,
      ),
    ).toBe('ok');
    expect(
      await accounts.login({
        email: 'member@example.test',
        password,
        address: null,
      }),
    ).not.toBeNull();
    expect(await mcp.resolve(value)).not.toBeNull();
    const [token] = await db.select().from(schema.mcpTokens);
    expect(token?.revokedAt).toBeNull();
  });

  it('refuses a super admin change from another site, a member or a wrong password', async () => {
    const promote = { targetId, superAdmin: true, acknowledged: false };
    requestHeaders.set('origin', 'https://elsewhere.test');
    expect(await setSuperAdminAction(promote, password)).toBe('failed');
    requestHeaders.set('origin', appUrl);
    expect(await setSuperAdminAction(promote, 'wrong-password-123')).toBe(
      'password',
    );
    await signIn(targetId);
    expect(await setSuperAdminAction(promote, password)).toBe('forbidden');
    const [target] = await db
      .select()
      .from(users)
      .where(eq(users.id, targetId));
    expect(target?.superAdmin).toBe(false);
    expect(await writes()).toEqual({ tokens: 0, mail: 0, audits: 0 });
  });

  it('a removed Super admin keeps their session but loses Admin', async () => {
    await db
      .update(users)
      .set({ superAdmin: true })
      .where(eq(users.id, targetId));
    expect(
      await setSuperAdminAction(
        { targetId, superAdmin: false, acknowledged: true },
        password,
      ),
    ).toBe('ok');
    await signIn(targetId);
    await expect(requireActor()).resolves.toMatchObject({ userId: targetId });
    expect(
      await setSuperAdminAction(
        { targetId: actorId, superAdmin: true, acknowledged: false },
        password,
      ),
    ).toBe('forbidden');
    const stored = await db
      .select({ revokedAt: sessions.revokedAt })
      .from(sessions)
      .where(eq(sessions.userId, targetId));
    expect(stored.every((session) => session.revokedAt === null)).toBe(true);
  });
});
