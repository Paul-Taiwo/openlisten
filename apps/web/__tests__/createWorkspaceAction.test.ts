import { randomBytes, randomUUID } from 'node:crypto';

import {
  ACCOUNT_SESSION_MS,
  DEFAULT_WORKSPACE_ID,
  createAccountAdmin,
  createAccounts,
  createDb,
  createPasswordHasher,
  createRedis,
  loadBootstrapConfig,
  runMigrations,
  schema,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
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
import { SUPER_ADMIN_LOCK } from '../../../packages/core/src/constants.ts';
import { createWorkspaceAction } from '../lib/admin/actions/createWorkspaceAction.ts';
import { reissueOwnerLinkAction } from '../lib/admin/actions/reissueOwnerLinkAction.ts';
import { SESSION_COOKIE } from '../lib/constants.ts';

const {
  mockDb,
  mockAccounts,
  mockAdmin,
  mockConfig,
  jar,
  requestHeaders,
  gate,
} = vi.hoisted(() => ({
  mockDb: vi.fn(),
  mockAccounts: vi.fn(),
  mockAdmin: vi.fn(),
  mockConfig: vi.fn(),
  jar: new Map<string, string>(),
  requestHeaders: new Headers(),
  gate: { open: false },
}));
vi.mock('../../../packages/core/src/accounts/tenancyEnabled.ts', () => ({
  tenancyEnabled: () => gate.open,
}));
vi.mock('@openlisten/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/core')>()),
  tenancyEnabled: () => gate.open,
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

const { invitations, securityEvents, sessions, users, workspaces } = schema;
const config = loadBootstrapConfig();
const redis = createRedis(config.REDIS_URL);
const namespace = `test:create-workspace:${randomUUID()}`;
const password = 'invented-creator-password';
const appUrl = 'http://localhost:3459';
const input = { name: 'Kudi', ownerEmail: 'owner@example.test' };
const LOCK_POLLS = 200;
const LOCK_POLL_MS = 20;
let db: ReturnType<typeof createDb>;
let hash: string;
let dispose = () => Promise.resolve();

beforeAll(async () => {
  const database = await createTestDatabase();
  dispose = database.drop;
  await runMigrations(database.url);
  db = createDb(database.url);
  dispose = async () => {
    try {
      await db.$client.end();
    } finally {
      await database.drop();
    }
  };
  await initializeSettings(db);
  hash = await createPasswordHasher().hash(password);
  mockDb.mockReturnValue(db);
  const options = { db, redis, now: () => new Date(), namespace };
  mockAccounts.mockReturnValue(createAccounts(options));
  mockAdmin.mockReturnValue(createAccountAdmin(options));
  mockConfig.mockReturnValue({ ...config, APP_URL: appUrl });
});

beforeEach(async () => {
  gate.open = true;
  jar.clear();
  requestHeaders.set('origin', appUrl);
  await db.delete(invitations);
  await db.delete(securityEvents);
  await db.delete(users);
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

async function signedIn(superAdmin: boolean) {
  const [user] = await db
    .insert(users)
    .values({
      email: `${randomUUID()}@example.test`,
      passwordHash: hash,
      passwordChangedAt: new Date(),
      superAdmin,
    })
    .returning({ id: users.id });
  if (user === undefined) throw new Error('No user');
  const token = randomBytes(32).toString('base64url');
  await db.insert(sessions).values({
    userId: user.id,
    tokenDigest: accountDigest(token),
    expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
  });
  jar.set(SESSION_COOKIE, token);
  return user.id;
}

async function untilWaiting() {
  for (let poll = 0; poll < LOCK_POLLS; poll += 1) {
    const [row] = await db.execute<{ waiting: number }>(
      sql`select count(*)::int as waiting from pg_stat_activity
          where wait_event_type = 'Lock' and datname = current_database()`,
    );
    if (row !== undefined && row.waiting > 0) return;
    await new Promise((done) => setTimeout(done, LOCK_POLL_MS));
  }
  throw new Error('The action never waited on the held lock');
}

async function whileSuperAdminsLocked<T>(
  start: () => Promise<T>,
  meanwhile: () => Promise<unknown>,
) {
  let release: () => void = () => undefined;
  const released = new Promise<void>((done) => {
    release = done;
  });
  let held: () => void = () => undefined;
  let failed: (error: unknown) => void = () => undefined;
  const holding = new Promise<void>((done, fail) => {
    held = done;
    failed = fail;
  });
  const holder = db
    .transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${SUPER_ADMIN_LOCK}, 0))`,
      );
      held();
      await released;
    })
    .catch((error: unknown) => {
      failed(error);
      throw error;
    });
  let running: Promise<T> | null = null;
  try {
    await holding;
    running = start();
    await untilWaiting();
    await meanwhile();
  } finally {
    release();
    await Promise.allSettled([holder, running]);
  }
  await holder;
  return running;
}

async function rows() {
  return {
    workspaces: (await db.select().from(workspaces)).length,
    invitations: (await db.select().from(invitations)).length,
  };
}

describe('createWorkspaceAction', () => {
  it('returns a fragment-only first-owner link for a super admin with the right password', async () => {
    await signedIn(true);
    const result = await createWorkspaceAction(input, password);
    if (result.status !== 'created') throw new Error(result.status);
    const url = new URL(result.url);
    expect(`${url.origin}${url.pathname}`).toBe(`${appUrl}/invite`);
    expect(url.search).toBe('');
    expect(new URLSearchParams(url.hash.slice(1)).get('token')).toHaveLength(
      43,
    );
  });

  it.each([
    {
      name: 'an ordinary user',
      superAdmin: false,
      secret: password,
      open: true,
      status: 'forbidden',
    },
    {
      name: 'a wrong password',
      superAdmin: true,
      secret: 'wrong-password',
      open: true,
      status: 'password',
    },
    {
      name: 'a closed gate',
      superAdmin: true,
      secret: password,
      open: false,
      status: 'gate',
    },
  ])('refuses $name without writing anything', async (row) => {
    await signedIn(row.superAdmin);
    gate.open = row.open;
    const before = await rows();
    expect(await createWorkspaceAction(input, row.secret)).toEqual({
      status: row.status,
    });
    expect(await rows()).toEqual(before);
  });

  it.each([
    {
      name: 'session is revoked',
      change: (userId: string) =>
        db.delete(sessions).where(eq(sessions.userId, userId)),
    },
    {
      name: 'password changes',
      change: (userId: string) =>
        db
          .update(users)
          .set({ passwordHash: 'changed', passwordChangedAt: new Date() })
          .where(eq(users.id, userId)),
    },
  ])(
    'writes nothing when the creator’s $name while creation waits for the lock',
    async ({ change }) => {
      const userId = await signedIn(true);
      const before = await rows();
      const result = await whileSuperAdminsLocked(
        () => createWorkspaceAction(input, password),
        () => change(userId),
      );
      expect(result.status).not.toBe('created');
      expect(await rows()).toEqual(before);
    },
  );

  it('reissues a first-owner link only for an onboarding workspace', async () => {
    await signedIn(true);
    const created = await createWorkspaceAction(input, password);
    if (created.status !== 'created') throw new Error(created.status);
    const [workspace] = await db
      .select({ id: invitations.workspaceId })
      .from(invitations);
    if (workspace === undefined) throw new Error('No workspace');
    const fresh = await reissueOwnerLinkAction(
      { workspaceId: workspace.id, ownerEmail: 'next@example.test' },
      password,
    );
    expect(fresh.status).toBe('created');
    expect(
      await reissueOwnerLinkAction(
        { workspaceId: DEFAULT_WORKSPACE_ID, ownerEmail: 'next@example.test' },
        password,
      ),
    ).toEqual({ status: 'ineligible' });
    await signedIn(false);
    expect(
      await reissueOwnerLinkAction(
        { workspaceId: workspace.id, ownerEmail: 'next@example.test' },
        password,
      ),
    ).toEqual({ status: 'forbidden' });
  });

  it('refuses a foreign Origin before anything else', async () => {
    await signedIn(true);
    requestHeaders.set('origin', 'https://elsewhere.test');
    const before = await rows();
    expect(await createWorkspaceAction(input, password)).toEqual({
      status: 'failed',
    });
    expect(await rows()).toEqual(before);
  });
});
