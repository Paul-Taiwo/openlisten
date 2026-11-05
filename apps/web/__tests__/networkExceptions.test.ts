import { randomBytes, randomUUID } from 'node:crypto';

import {
  ACCOUNT_SESSION_MS,
  createAccounts,
  createDb,
  createRedis,
  DEFAULT_WORKSPACE_ID,
  loadBootstrapConfig,
  runMigrations,
  schema,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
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

import { accountDigest } from '../../../packages/core/src/accounts/accountDigest.ts';
import { SESSION_COOKIE } from '../lib/constants.ts';
import { approveNetworkExceptionAction } from '../lib/admin/approveNetworkExceptionAction.ts';
import { removeNetworkExceptionAction } from '../lib/admin/removeNetworkExceptionAction.ts';
import type { NetworkForm, NetworkOutcome } from '../lib/types.ts';

const { mockDb, mockAccounts, mockConfig, mockJar } = vi.hoisted(() => ({
  mockDb: vi.fn(),
  mockAccounts: vi.fn(),
  mockConfig: vi.fn(),
  mockJar: new Map<string, string>(),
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
    Promise.resolve(new Headers({ origin: 'http://localhost:3458' })),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockDb }));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));

const {
  memberships,
  networkExceptions,
  securityEvents,
  sessions,
  users,
  workspaces,
} = schema;
const config = loadBootstrapConfig();
const redis = createRedis(config.REDIS_URL);
const namespace = `test:web-network:${randomUUID()}`;
const password = 'invented-super-admin-password';
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let hash: string;
let accounts: ReturnType<typeof createAccounts>;

async function person(superAdmin: boolean) {
  const [user] = await db
    .insert(users)
    .values({
      email: `${randomUUID()}@example.test`,
      passwordHash: hash,
      passwordChangedAt: new Date(),
      superAdmin,
    })
    .returning();
  if (user === undefined) throw new Error('No user');
  await db.insert(memberships).values({
    workspaceId: DEFAULT_WORKSPACE_ID,
    userId: user.id,
    role: 'owner',
  });
  const token = randomBytes(32).toString('base64url');
  await db.insert(sessions).values({
    userId: user.id,
    tokenDigest: accountDigest(token),
    expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
  });
  return token;
}

async function revision(workspaceId = DEFAULT_WORKSPACE_ID) {
  const [row] = await db
    .select({ revision: workspaces.networkPolicyRevision })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  if (row === undefined) throw new Error('No workspace');
  return row.revision;
}

async function written() {
  return {
    rows: (await db.select().from(networkExceptions)).length,
    events: (
      await db
        .select()
        .from(securityEvents)
        .where(eq(securityEvents.targetType, 'network-exception'))
    ).length,
    revision: await revision(),
  };
}

async function draft(change: Partial<NetworkForm> = {}): Promise<NetworkForm> {
  return {
    workspaceId: DEFAULT_WORKSPACE_ID,
    revision: await revision(),
    label: 'Internal feeds',
    scheme: 'http',
    host: 'feeds.zuripay.internal',
    port: '8443',
    address: '10.20.0.1',
    cidr: '10.20.0.0/24',
    smtpTls: '',
    ...change,
  };
}

function acknowledgementOf(outcome: NetworkOutcome) {
  if (outcome.status !== 'confirm') throw new Error(outcome.status);
  return { proposal: outcome.proposal, risks: outcome.risks };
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
  mockAccounts.mockReturnValue(accounts);
  mockConfig.mockReturnValue({
    ...config,
    APP_URL: 'http://localhost:3458',
    TRUSTED_PROXY: false,
  });
});

beforeEach(async () => {
  vi.restoreAllMocks();
  mockJar.clear();
  await db.delete(networkExceptions);
  await db.delete(securityEvents);
  await db.update(workspaces).set({ networkPolicyRevision: 0 });
  await db.delete(users);
  mockJar.set(SESSION_COOKIE, await person(true));
});

afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

describe('approveNetworkExceptionAction boundary', () => {
  it('refuses a non-super-admin before any proof or write', async () => {
    mockJar.set(SESSION_COOKIE, await person(false));
    const proof = vi.spyOn(accounts, 'proveStepUp');
    expect(
      await approveNetworkExceptionAction(await draft(), password, null),
    ).toEqual({ status: 'forbidden' });
    expect(proof).not.toHaveBeenCalled();
    expect((await written()).rows).toBe(0);
  });

  it.each([
    ['a malformed acknowledgement', {}, { proposal: 'any', risks: [] }],
    ['an admin-scope submission', { scope: { kind: 'admin' } }, null],
  ])('refuses %s as invalid before any proof', async (name, extra, ack) => {
    const proof = vi.spyOn(accounts, 'proveStepUp');
    expect(
      await approveNetworkExceptionAction(
        { ...(await draft()), ...extra },
        password,
        ack,
      ),
    ).toEqual({ status: 'invalid', keys: [] });
    expect(proof).not.toHaveBeenCalled();
    expect((await written()).rows).toBe(0);
  });
});

describe('approveNetworkExceptionAction risk confirmation', () => {
  it('asks for the exact canonical proposal and its risks before any proof', async () => {
    const proof = vi.spyOn(accounts, 'proveStepUp');
    const outcome = await approveNetworkExceptionAction(
      await draft({ host: 'Feeds.Zuripay.Internal' }),
      password,
      null,
    );
    expect(outcome).toEqual({
      status: 'confirm',
      proposal: {
        workspaceId: DEFAULT_WORKSPACE_ID,
        revision: 0,
        label: 'Internal feeds',
        scheme: 'http',
        host: 'feeds.zuripay.internal',
        port: 8443,
        address: '10.20.0.1',
        cidr: '10.20.0.0/24',
        smtpTls: null,
      },
      risks: ['range', 'cleartext'],
      addresses: '256',
    });
    expect(proof).not.toHaveBeenCalled();
    expect(await written()).toEqual({ rows: 0, events: 0, revision: 0 });
  });

  it.each([
    ['host', { host: 'other.zuripay.internal' }],
    ['port', { port: '8444' }],
    ['range', { cidr: '10.20.0.0/23' }],
    ['workspace', { workspaceId: 'second' }],
    ['revision', { revision: 9 }],
  ])(
    'asks again when the %s changed after confirmation',
    async (name, change) => {
      const [second] = await db
        .insert(workspaces)
        .values({ name: 'Ledgerly' })
        .returning();
      if (second === undefined) throw new Error('No workspace');
      const asked = acknowledgementOf(
        await approveNetworkExceptionAction(await draft(), password, null),
      );
      const edited = await draft({
        ...change,
        ...('workspaceId' in change ? { workspaceId: second.id } : {}),
      });
      expect(
        (await approveNetworkExceptionAction(edited, password, asked)).status,
      ).toBe('confirm');
      expect((await written()).rows).toBe(0);
    },
  );

  it('asks again when the acknowledgement leaves out a risk', async () => {
    const asked = acknowledgementOf(
      await approveNetworkExceptionAction(await draft(), password, null),
    );
    expect(
      (
        await approveNetworkExceptionAction(await draft(), password, {
          ...asked,
          risks: ['range'],
        })
      ).status,
    ).toBe('confirm');
    expect((await written()).rows).toBe(0);
  });

  it('writes nothing for a confirmed proposal with a wrong password', async () => {
    const asked = acknowledgementOf(
      await approveNetworkExceptionAction(await draft(), password, null),
    );
    expect(
      await approveNetworkExceptionAction(
        await draft(),
        'not-the-password',
        asked,
      ),
    ).toEqual({ status: 'password' });
    expect(await written()).toEqual({ rows: 0, events: 0, revision: 0 });
  });

  it.each([
    ['a private range', { scheme: 'https' }],
    ['cleartext http', { cidr: '' }],
    ['both', {}],
  ])(
    'approves %s once its exact acknowledgement arrives',
    async (name, change) => {
      const asked = acknowledgementOf(
        await approveNetworkExceptionAction(
          await draft(change),
          password,
          null,
        ),
      );
      expect(
        await approveNetworkExceptionAction(
          await draft(change),
          password,
          asked,
        ),
      ).toEqual({ status: 'ok' });
      expect(await written()).toEqual({ rows: 1, events: 1, revision: 1 });
    },
  );

  it('approves an exact https address in one save with no risk prompt', async () => {
    expect(
      await approveNetworkExceptionAction(
        await draft({ scheme: 'https', cidr: '' }),
        password,
        null,
      ),
    ).toEqual({ status: 'ok' });
    expect(await written()).toEqual({ rows: 1, events: 1, revision: 1 });
  });
});

describe('approveNetworkExceptionAction under the scope lock', () => {
  const plain = { scheme: 'https', cidr: '' };

  it('refuses a stale revision without rows, revision or audit', async () => {
    const stale = await draft(plain);
    await db
      .update(workspaces)
      .set({ networkPolicyRevision: 5 })
      .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
    expect(await approveNetworkExceptionAction(stale, password, null)).toEqual({
      status: 'conflict',
    });
    expect(await written()).toEqual({ rows: 0, events: 0, revision: 5 });
    await db
      .update(workspaces)
      .set({ networkPolicyRevision: 0 })
      .where(eq(workspaces.id, DEFAULT_WORKSPACE_ID));
  });

  it('refuses when super admin authority is gone by the time the lock is held', async () => {
    const original = accounts.stepUpHolds.bind(accounts);
    const holds = vi
      .spyOn(accounts, 'stepUpHolds')
      .mockImplementation(async (token, proof, tx) => {
        await tx
          .update(users)
          .set({ superAdmin: false })
          .where(eq(users.id, proof.userId));
        return original(token, proof, tx);
      });
    expect(
      await approveNetworkExceptionAction(await draft(plain), password, null),
    ).toEqual({ status: 'password' });
    expect(holds).toHaveBeenCalledOnce();
    expect(await written()).toEqual({ rows: 0, events: 0, revision: 0 });
  });
});

describe('removeNetworkExceptionAction', () => {
  async function approved() {
    await approveNetworkExceptionAction(
      await draft({ scheme: 'https', cidr: '' }),
      password,
      null,
    );
    const [row] = await db.select().from(networkExceptions);
    if (row === undefined) throw new Error('No exception');
    return row.id;
  }

  it('refuses a non-super-admin, a wrong password and a stale revision without writing', async () => {
    const id = await approved();
    const removal = { workspaceId: DEFAULT_WORKSPACE_ID, revision: 1, id };
    expect(
      await removeNetworkExceptionAction(removal, 'not-the-password'),
    ).toEqual({ status: 'password' });
    expect(
      await removeNetworkExceptionAction({ ...removal, revision: 0 }, password),
    ).toEqual({ status: 'conflict' });
    mockJar.set(SESSION_COOKIE, await person(false));
    expect(await removeNetworkExceptionAction(removal, password)).toEqual({
      status: 'forbidden',
    });
    expect(await written()).toEqual({ rows: 1, events: 1, revision: 1 });
  });

  it('removes the exception, raises the revision and audits the removal', async () => {
    const id = await approved();
    expect(
      await removeNetworkExceptionAction(
        { workspaceId: DEFAULT_WORKSPACE_ID, revision: 1, id },
        password,
      ),
    ).toEqual({ status: 'ok' });
    expect(await written()).toEqual({ rows: 0, events: 2, revision: 2 });
  });
});
