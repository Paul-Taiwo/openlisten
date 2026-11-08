import { randomBytes, randomUUID } from 'node:crypto';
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
import {
  createAccounts,
  createDb,
  createMembers,
  createRedis,
  DEFAULT_WORKSPACE_ID,
  loadBootstrapConfig,
  readAdminSettings,
  runMigrations,
  schema,
  writeAdminSettings,
  ACCOUNT_SESSION_MS,
} from '@openlisten/core';
import { accountDigest } from '../../../packages/core/src/accounts/accountDigest.ts';
import { createTestDatabase } from '../../../packages/core/src/testing/createTestDatabase.ts';
import { testPasswordHasher } from '../../../packages/core/src/testing/testPasswordHasher.ts';
import { initializeSettings } from '../../../packages/core/src/testing/initializeSettings.ts';
import { testEnv } from '../../../packages/core/src/testing/testEnv.ts';
import { authorizedScope } from '../lib/auth/authorizedScope.ts';
import { changeMembershipAction } from '../lib/members/changeMembershipAction.ts';
import { acceptInvitationAction } from '../lib/members/acceptInvitationAction.ts';
import { inspectInvitationAction } from '../lib/members/inspectInvitationAction.ts';
import { SESSION_COOKIE } from '../lib/constants.ts';

const {
  mockDb,
  mockAccounts,
  mockMembers,
  mockConfig,
  mockJar,
  mockOrigin,
  mockLog,
  mockForwarded,
} = vi.hoisted(() => ({
  mockDb: vi.fn(),
  mockAccounts: vi.fn(),
  mockMembers: vi.fn(),
  mockConfig: vi.fn(),
  mockJar: new Map<string, string>(),
  mockOrigin: { value: 'http://localhost:3457' },
  mockForwarded: { value: null as string | null },
  mockLog: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => {
        const value = mockJar.get(name);
        return value === undefined ? undefined : { value };
      },
    }),
  headers: () =>
    Promise.resolve(
      new Headers({
        origin: mockOrigin.value,
        ...(mockForwarded.value === null
          ? {}
          : { 'x-forwarded-for': mockForwarded.value }),
      }),
    ),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockDb }));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverMembers.ts', () => ({
  serverMembers: mockMembers,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));
vi.mock('../lib/accounts/logAccountFailure.ts', () => ({
  logAccountFailure: mockLog,
}));
const { users, memberships, sessions, invitations, adminSettings } = schema;
const config = loadBootstrapConfig();
const redis = createRedis(config.REDIS_URL);
const namespace = `test:web-members:${randomUUID()}`;
const password = 'invented-members-password';
const now = () => new Date('2026-10-15T12:00:00Z');
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let accounts: ReturnType<typeof createAccounts>;
let service: ReturnType<typeof createMembers>;
let hash: string;
let owner: string;
let admin: string;
async function person(email: string, role: 'owner' | 'admin' | 'member') {
  const [user] = await db
    .insert(users)
    .values({
      email,
      passwordHash: hash,
      passwordChangedAt: now(),
      superAdmin: true,
    })
    .returning();
  if (user === undefined) throw new Error('No user');
  await db
    .insert(memberships)
    .values({ workspaceId: DEFAULT_WORKSPACE_ID, userId: user.id, role });
  const token = randomBytes(32).toString('base64url');
  await db.insert(sessions).values({
    userId: user.id,
    tokenDigest: accountDigest(token),
    expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
  });
  return token;
}
beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  await initializeSettings(db);
  const state = await readAdminSettings(db);
  const written = await writeAdminSettings(
    db,
    testEnv(),
    {
      revision: state.revision,
      set: {},
      clear: [],
      limits: {},
      clearLimits: [],
      plans: null,
      signup: null,
      email: {
        settings: { host: 'smtp.invented.test', port: 587, from: 'a@x.test' },
        password: null,
      },
    },
    new Date(),
    () => Promise.resolve(true),
  );
  if (written.status !== 'ok') throw new Error(written.status);
  hash = await testPasswordHasher().hash(password);
  accounts = createAccounts({
    passwords: testPasswordHasher(),
    db,
    redis,
    now: () => new Date(),
    namespace,
  });
  service = createMembers({
    passwords: testPasswordHasher(),
    db,
    redis,
    now: () => new Date(),
    namespace,
  });
  mockDb.mockReturnValue(db);
  mockAccounts.mockReturnValue(accounts);
  mockMembers.mockReturnValue(service);
  mockConfig.mockReturnValue({
    ...config,
    APP_URL: 'http://localhost:3457',
    TRUSTED_PROXY: false,
  });
});
beforeEach(async () => {
  mockJar.clear();
  mockOrigin.value = 'http://localhost:3457';
  mockForwarded.value = null;
  await db.delete(invitations);
  await db.delete(users);
  owner = await person('owner@example.test', 'owner');
  admin = await person('admin@example.test', 'admin');
  mockJar.set(SESSION_COOKIE, owner);
});
afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});
const invite = () =>
  changeMembershipAction({
    kind: 'invite',
    workspaceId: DEFAULT_WORKSPACE_ID,
    email: 'new@example.test',
    role: 'member',
    password,
  });
function tokenFrom(url: string) {
  return new URLSearchParams(new URL(url).hash.slice(1)).get('token');
}

describe('membership server boundaries', () => {
  it('requires Origin and owner membership before issuing a link', async () => {
    mockOrigin.value = 'https://foreign.invalid';
    expect(await invite()).toEqual({ status: 'forbidden' });
    mockOrigin.value = 'http://localhost:3457';
    mockJar.set(SESSION_COOKIE, admin);
    expect(await invite()).toEqual({ status: 'forbidden' });
    expect(await db.select().from(invitations)).toHaveLength(0);
  });
  it('returns a fragment-only copy-once link and keeps only a digest', async () => {
    const result = await invite();
    if (result.status !== 'invited') throw new Error('No invite');
    expect(new URL(result.url).pathname).toBe('/invite');
    expect(new URL(result.url).search).toBe('');
    const token = tokenFrom(result.url);
    expect(token).not.toBeNull();
    expect(JSON.stringify(await db.select().from(invitations))).not.toContain(
      token,
    );
  });
  it('refuses malformed passwords and a bad password without writes', async () => {
    expect(
      await changeMembershipAction({
        kind: 'invite',
        workspaceId: DEFAULT_WORKSPACE_ID,
        email: 'new@example.test',
        role: 'member',
        password: 42,
      }),
    ).toEqual({ status: 'invalid' });
    expect(
      await changeMembershipAction({
        kind: 'invite',
        workspaceId: DEFAULT_WORKSPACE_ID,
        email: 'new@example.test',
        role: 'member',
        password: 'wrong',
      }),
    ).toEqual({ status: 'password' });
    expect(await db.select().from(invitations)).toHaveLength(0);
  });
  it('does not disclose an invitation to the wrong signed-in account', async () => {
    const result = await invite();
    if (result.status !== 'invited') throw new Error('No invite');
    const token = tokenFrom(result.url);
    if (token === null) throw new Error('No token');
    expect(await inspectInvitationAction(token)).toEqual({
      status: 'wrong-account',
    });
    expect(await acceptInvitationAction(token)).toEqual({
      status: 'wrong-account',
    });
    mockJar.clear();
    expect(await inspectInvitationAction(token)).toMatchObject({
      status: 'ready',
      email: 'new@example.test',
    });
    expect(await acceptInvitationAction(token)).toEqual({
      status: 'confirm',
    });
    const [invitee] = await db
      .select()
      .from(users)
      .where(eq(users.email, 'new@example.test'));
    if (invitee === undefined) throw new Error('No account');
    expect(invitee.emailVerifiedAt).toBeNull();
    expect(
      await db
        .select()
        .from(memberships)
        .where(eq(memberships.userId, invitee.id)),
    ).toEqual([]);
  });
  it.each([
    { trusted: false, expected: null },
    { trusted: true, expected: '203.0.113.9' },
  ])(
    'inspects with the trusted client address only behind a trusted proxy ($trusted)',
    async ({ trusted, expected }) => {
      const result = await invite();
      if (result.status !== 'invited') throw new Error('No invite');
      const token = tokenFrom(result.url);
      if (token === null) throw new Error('No token');
      mockConfig.mockReturnValue({
        ...config,
        APP_URL: 'http://localhost:3457',
        TRUSTED_PROXY: trusted,
      });
      mockForwarded.value = '198.51.100.1, 203.0.113.9';
      mockJar.clear();
      const inspect = vi.spyOn(service, 'inspect');
      try {
        expect(await inspectInvitationAction(token)).toMatchObject({
          status: 'ready',
        });
        expect(inspect).toHaveBeenCalledWith(token, null, expected);
      } finally {
        inspect.mockRestore();
        mockConfig.mockReturnValue({
          ...config,
          APP_URL: 'http://localhost:3457',
          TRUSTED_PROXY: false,
        });
      }
    },
  );

  it('does not consume or inspect without Origin', async () => {
    const result = await invite();
    if (result.status !== 'invited') throw new Error('No invite');
    const token = tokenFrom(result.url);
    if (token === null) throw new Error('No token');
    mockJar.clear();
    mockOrigin.value = 'https://foreign.invalid';
    expect(await inspectInvitationAction(token)).toEqual({ status: 'invalid' });
    expect(await acceptInvitationAction(token)).toEqual({
      status: 'invalid',
    });
    expect((await db.select().from(invitations))[0]?.acceptedAt).toBeNull();
  });
  it.each([['while admin settings are invalid', { value: '{"values":7}' }]])(
    'refuses invite and Leave %s but still allows reads',
    async (label, broken) => {
      const [adminRow] = await db.select().from(adminSettings);
      if (adminRow === undefined) throw new Error('admin settings missing');
      const leave = () =>
        changeMembershipAction({
          kind: 'leave',
          workspaceId: DEFAULT_WORKSPACE_ID,
          password,
        });
      const adminMemberships = async () =>
        db
          .select()
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(eq(users.email, 'admin@example.test'));
      await db.update(adminSettings).set(broken);
      try {
        expect(await invite(), label).toEqual({ status: 'forbidden' });
        expect(await db.select().from(invitations)).toHaveLength(0);
        mockJar.set(SESSION_COOKIE, admin);
        expect((await leave()).status, label).not.toBe('ok');
        expect(await adminMemberships()).toHaveLength(1);
        expect(
          await authorizedScope(['read'], {
            workspaceId: DEFAULT_WORKSPACE_ID,
          }),
        ).not.toBeNull();
        expect(await accounts.resolve(admin)).not.toBeNull();
      } finally {
        await db.update(adminSettings).set({
          value: adminRow.value,
        });
      }
      expect((await leave()).status).toBe('ok');
      expect(await adminMemberships()).toHaveLength(0);
    },
  );
  it('lets an ordinary owner issue an invitation', async () => {
    await db.update(users).set({ superAdmin: false });
    expect(await invite()).toMatchObject({ status: 'invited' });
    expect(await db.select().from(invitations)).toHaveLength(1);
  });
  it('revocation is visible to a previously resolved session on its next request', async () => {
    const actor = await accounts.resolve(admin);
    if (actor === null) throw new Error('No actor');
    expect(
      await service.change(owner, {
        kind: 'remove',
        workspaceId: DEFAULT_WORKSPACE_ID,
        userId: actor.userId,
        password,
      }),
    ).toEqual({ status: 'ok' });
    mockJar.set(SESSION_COOKIE, admin);
    expect(await invite()).toEqual({ status: 'forbidden' });
    expect(
      await db.select().from(users).where(eq(users.id, actor.userId)),
    ).toHaveLength(1);
  });
});
