import { randomUUID } from 'node:crypto';

import {
  createAccounts,
  createDb,
  createRedis,
  loadConfig,
  runMigrations,
  schema,
} from '@openlisten/core';
import {
  createTestDatabase,
  testPasswordHasher,
} from '@openlisten/core/testing';
import { eq } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { accountPageData } from '../lib/accounts/accountPageData.ts';
import { createAccount } from '../app/bootstrap/createAccount.ts';
import { resetPassword } from '../app/reset/resetPassword.ts';
import { changePassword } from '../app/account/changePassword.ts';
import { logoutEverywhere } from '../app/account/logoutEverywhere.ts';
import { login } from '../app/login/login.ts';
import { logout } from '../app/login/logout.ts';
import { stepUpProof } from '../lib/auth/stepUpProof.ts';
import { requireActor } from '../lib/auth/requireActor.ts';
import { PROJECT_COOKIE, SESSION_COOKIE } from '../lib/constants.ts';

const {
  jar,
  requestHeaders,
  mockAccounts,
  mockConfig,
  mockRedirect,
  mockFailure,
  mockLogError,
} = vi.hoisted(() => ({
  mockFailure: vi.fn(),
  mockLogError: vi.fn(),
  jar: new Map<string, string>(),
  requestHeaders: new Headers(),
  mockAccounts: vi.fn(),
  mockConfig: vi.fn(),
  mockRedirect: vi.fn((path: string): never => {
    throw new Error(`redirect:${path}`);
  }),
}));
vi.mock('server-only', () => ({}));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ error: mockLogError }),
}));
vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        jar.has(name) ? { value: jar.get(name) } : undefined,
      set: (name: string, value: string) => {
        jar.set(name, value);
      },
      delete: (name: string) => {
        jar.delete(name);
      },
    }),
  headers: () => Promise.resolve(requestHeaders),
}));
vi.mock('next/navigation', () => ({ redirect: mockRedirect }));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: () => db }));
vi.mock('../lib/server/serverPacks.ts', () => ({
  serverPacks: () => Promise.resolve([]),
}));

const config = loadConfig();
const redis = createRedis(config.REDIS_URL);
const namespace = `test:web-accounts:${randomUUID()}`;
const password = 'invented-account-password';
let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let accounts: ReturnType<typeof createAccounts>;
let ownerId: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  accounts = createAccounts({
    passwords: testPasswordHasher(),
    db,
    redis,
    namespace,
    now: () => new Date(),
  });
  const token = await accounts.issueToken({ purpose: 'bootstrap' });
  expect(
    await accounts.bootstrap({ token, email: 'owner@example.test', password }),
  ).toBe(true);
  const [owner] = await db.select({ id: schema.users.id }).from(schema.users);
  if (owner === undefined) throw new Error('Owner missing');
  ownerId = owner.id;
  mockAccounts.mockReturnValue(accounts);
  mockConfig.mockReturnValue({
    ...config,
    APP_URL: 'https://openlisten.test',
    TRUSTED_PROXY: false,
    ADMIN_PASSWORD: 'old-env-password',
    SESSION_SECRET: 'old-session-signing-key',
  });
});
beforeEach(async () => {
  jar.clear();
  mockAccounts.mockReturnValue(accounts);
  mockFailure.mockReset();
  mockLogError.mockClear();
  requestHeaders.set('origin', 'https://openlisten.test');
  await db
    .update(schema.users)
    .set({ disabledAt: null, superAdmin: true })
    .where(eq(schema.users.id, ownerId));
  mockRedirect.mockClear();
});
afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

async function signIn() {
  const form = new FormData();
  form.set('email', 'owner@example.test');
  form.set('password', password);
  await expect(login({ error: null }, form)).rejects.toThrow('redirect:/');
  return jar.get(SESSION_COOKIE) ?? '';
}

describe('database-backed web authentication', () => {
  it('requires a current DB session and rejects old or forged cookies', async () => {
    for (const token of ['old.signed.cookie', 'x'.repeat(43)]) {
      jar.set(SESSION_COOKIE, token);
      await expect(requireActor()).rejects.toThrow('redirect:/login');
    }
    await signIn();
    await expect(requireActor()).resolves.toMatchObject({ userId: ownerId });
    await db
      .update(schema.users)
      .set({ disabledAt: new Date() })
      .where(eq(schema.users.id, ownerId));
    await expect(requireActor()).rejects.toThrow('redirect:/login');
  });

  it('replaces the old browser session on login and logout revokes only this browser', async () => {
    const first = await signIn();
    const other = await accounts.login({
      email: 'owner@example.test',
      password,
      address: null,
    });
    const second = await signIn();
    expect(first).not.toBe(second);
    expect(await accounts.resolve(first)).toBeNull();
    await expect(logout()).rejects.toThrow('redirect:/login');
    expect(await accounts.resolve(second)).toBeNull();
    expect(await accounts.resolve(other?.token ?? '')).not.toBeNull();
    expect(jar.has(SESSION_COOKIE)).toBe(false);
  });

  it('uses the acting password for step-up, not ADMIN_PASSWORD', async () => {
    await signIn();
    expect(await stepUpProof('old-env-password')).toBeNull();
    expect(await stepUpProof(password)).not.toBeNull();
  });

  it('refuses login and logout from another origin without touching the session', async () => {
    const token = await signIn();
    requestHeaders.set('origin', 'https://attacker.test');
    const form = new FormData();
    form.set('email', 'owner@example.test');
    form.set('password', password);
    expect((await login({ error: null }, form)).error).not.toBeNull();
    await expect(logout()).rejects.toThrow('origin');
    expect(await accounts.resolve(token)).not.toBeNull();
    expect(jar.get(SESSION_COOKIE)).toBe(token);
  });

  it('refuses a password change and signing out everywhere from another origin before reading the session', async () => {
    const state = { error: null, completed: false };
    const form = new FormData();
    form.set('currentPassword', password);
    form.set('password', 'invented-new-password');
    requestHeaders.set('origin', 'https://attacker.test');
    expect((await changePassword(state, form)).completed).toBe(false);
    expect((await logoutEverywhere()).completed).toBe(false);
    expect(mockRedirect).not.toHaveBeenCalled();
    requestHeaders.set('origin', 'https://openlisten.test');
    const token = await signIn();
    requestHeaders.set('origin', 'https://attacker.test');
    expect((await changePassword(state, form)).completed).toBe(false);
    expect((await logoutEverywhere()).completed).toBe(false);
    expect(await accounts.resolve(token)).not.toBeNull();
    expect(jar.get(SESSION_COOKIE)).toBe(token);
    expect(await stepUpProof(password)).not.toBeNull();
  });

  it('refuses claim and reset from another origin, and password changes revoke the browser', async () => {
    const signed = await signIn();
    requestHeaders.set('origin', 'https://attacker.test');
    const invalid = new FormData();
    const state = { error: null, completed: false };
    expect((await createAccount(state, invalid)).completed).toBe(false);
    expect((await resetPassword(state, invalid)).completed).toBe(false);
    requestHeaders.set('origin', 'https://openlisten.test');
    const form = new FormData();
    form.set('currentPassword', password);
    form.set('password', 'invented-new-password');
    try {
      expect((await changePassword(state, form)).completed).toBe(true);
      expect(await accounts.resolve(signed)).toBeNull();
      expect(jar.get(SESSION_COOKIE)).toBe(signed);
    } finally {
      const token = await accounts.issueToken({
        purpose: 'password-reset',
        email: 'owner@example.test',
      });
      expect(await accounts.resetPassword({ token, password })).toBe(true);
    }
  });

  it('signs out everywhere through the account action', async () => {
    const first = await signIn();
    const other = await accounts.login({
      email: 'owner@example.test',
      password,
      address: null,
    });
    await expect(logoutEverywhere()).rejects.toThrow('redirect:/login');
    expect(await accounts.resolve(first)).toBeNull();
    expect(await accounts.resolve(other?.token ?? '')).toBeNull();
    expect(jar.has(SESSION_COOKIE)).toBe(false);
  });

  it('shows unavailable reset links without revoking a current session, then consumes a valid link once', async () => {
    const signed = await signIn();
    const state = { error: null, completed: false };
    const form = new FormData();
    form.set('token', 'x'.repeat(43));
    form.set('password', password);
    expect(await resetPassword(state, form)).toMatchObject({
      completed: false,
      unavailable: true,
    });
    expect(await accounts.resolve(signed)).not.toBeNull();
    expect(jar.get(SESSION_COOKIE)).toBe(signed);
    const token = await accounts.issueToken({
      purpose: 'password-reset',
      email: 'owner@example.test',
    });
    form.set('token', token ?? '');
    expect((await resetPassword(state, form)).completed).toBe(true);
    expect(await accounts.resolve(signed)).toBeNull();
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect(await resetPassword(state, form)).toMatchObject({
      completed: false,
      unavailable: true,
    });
  });

  it('keeps errors recoverable when account operations reject', async () => {
    const signed = await signIn();
    mockFailure.mockRejectedValue(new Error('Unavailable'));
    mockAccounts.mockReturnValue({
      ...accounts,
      login: mockFailure,
      resetPassword: mockFailure,
      changePassword: mockFailure,
      logoutEverywhere: mockFailure,
    });
    const state = { error: null, completed: false };
    const form = new FormData();
    form.set('email', 'owner@example.test');
    form.set('password', password);
    form.set('currentPassword', password);
    expect((await login({ error: null }, form)).error).not.toBeNull();
    expect(await resetPassword(state, form)).toMatchObject({
      completed: false,
    });
    expect((await changePassword(state, form)).error).not.toBeNull();
    expect((await logoutEverywhere()).error).not.toBeNull();
    expect(mockLogError).toHaveBeenCalledTimes(4);
    expect(jar.get(SESSION_COOKIE)).toBe(signed);
    expect(await accounts.resolve(signed)).not.toBeNull();
  });

  it('loads the account shell only from current active memberships, ignoring a foreign project cookie', async () => {
    const [other] = await db
      .insert(schema.workspaces)
      .values({ name: 'Other workspace' })
      .returning();
    if (other === undefined) throw new Error('Workspace missing');
    const [ownProject] = await db
      .insert(schema.projects)
      .values({
        workspaceId: '00000000-0000-4000-8000-000000000001',
        name: 'Own project',
        website: 'https://own.example',
        description: 'Invented',
        keywords: ['Own'],
        draft: false,
      })
      .returning();
    const [foreign] = await db
      .insert(schema.projects)
      .values({
        workspaceId: other.id,
        name: 'Foreign project',
        website: 'https://foreign.example',
        description: 'Invented',
        keywords: ['Foreign'],
        draft: false,
      })
      .returning();
    if (ownProject === undefined || foreign === undefined)
      throw new Error('Project missing');
    try {
      jar.set(PROJECT_COOKIE, foreign.id);
      const data = await accountPageData(
        { userId: ownerId, superAdmin: true },
        new Date(),
      );
      expect(data.email).toBe('owner@example.test');
      expect(data.shell.projects.map((project) => project.id)).toEqual([
        ownProject.id,
      ]);
      expect(data.shell.project?.id).toBe(ownProject.id);
      await db
        .update(schema.workspaces)
        .set({ status: 'suspended' })
        .where(eq(schema.workspaces.id, ownProject.workspaceId));
      expect(
        (
          await accountPageData(
            { userId: ownerId, superAdmin: true },
            new Date(),
          )
        ).shell.projects,
      ).toEqual([]);
    } finally {
      await db
        .update(schema.workspaces)
        .set({ status: 'active' })
        .where(eq(schema.workspaces.id, ownProject.workspaceId));
      await db
        .delete(schema.projects)
        .where(eq(schema.projects.id, ownProject.id));
      await db
        .delete(schema.workspaces)
        .where(eq(schema.workspaces.id, other.id));
    }
  });

  it('allows ordinary accounts to sign in with their own password', async () => {
    await signIn();
    await db
      .update(schema.users)
      .set({ superAdmin: false })
      .where(eq(schema.users.id, ownerId));
    await expect(requireActor()).resolves.toMatchObject({
      userId: ownerId,
      superAdmin: false,
    });
    const form = new FormData();
    form.set('email', 'owner@example.test');
    form.set('password', password);
    await expect(login({ error: null }, form)).rejects.toThrow('redirect:/');
  });
});
