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
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { accountDigest } from '../../../packages/core/src/accounts/accountDigest.ts';
import {
  createTestDatabase,
  initializeSettings,
  testPasswordHasher,
} from '@openlisten/core/testing';
import AdminPage from '../app/admin/page.tsx';
import { SESSION_COOKIE } from '../lib/constants.ts';
import { saveAdminAction } from '../lib/admin/saveAdminAction.ts';
import type { AdminData, AdminForm } from '../lib/types.ts';

const {
  mockDb,
  mockAccounts,
  mockConfig,
  mockJar,
  mockWrite,
  mockImpact,
  mockLoader,
  mockRequireActor,
  mockAccountPage,
} = vi.hoisted(() => ({
  mockDb: vi.fn(),
  mockAccounts: vi.fn(),
  mockConfig: vi.fn(),
  mockJar: new Map<string, string>(),
  mockWrite: vi.fn(),
  mockImpact: vi.fn(),
  mockLoader: vi.fn(),
  mockRequireActor: vi.fn(),
  mockAccountPage: vi.fn(),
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
vi.mock('../lib/admin/adminData.ts', () => ({
  adminData: mockLoader,
}));
vi.mock('../lib/auth/requireActor.ts', () => ({
  requireActor: mockRequireActor,
}));
vi.mock('../lib/accounts/accountPageData.ts', () => ({
  accountPageData: mockAccountPage,
}));
vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWrite.mockImplementation(actual.writeAdminSettings);
  mockImpact.mockImplementation(actual.limitImpact);
  return {
    ...actual,
    writeAdminSettings: mockWrite,
    limitImpact: mockImpact,
  };
});

const { adminSettings, memberships, projects, sessions, users } = schema;
const config = loadBootstrapConfig();
const redis = createRedis(config.REDIS_URL);
const namespace = `test:web-admin:${randomUUID()}`;
const password = 'invented-super-admin-password';
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let hash: string;
let accounts: ReturnType<typeof createAccounts>;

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

async function adminRow() {
  const [row] = await db.select().from(adminSettings);
  if (row === undefined) throw new Error('no admin settings row');
  return row;
}

function save(form: AdminForm, typed = password, acknowledged = false) {
  return adminRow().then((row) =>
    saveAdminAction(form, typed, row.revision, acknowledged),
  );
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
  vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
  mockJar.clear();
  mockWrite.mockClear();
  mockImpact.mockClear();
  mockLoader.mockReset();
  await db.delete(projects);
  await db.delete(users);
  mockJar.set(SESSION_COOKIE, await person('super-admin@example.test', true));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

describe('admin access', () => {
  it('refuses a non-super-admin before any admin loader or write runs', async () => {
    mockJar.set(SESSION_COOKIE, await person('owner@example.test', false));
    mockRequireActor.mockResolvedValue({ userId: 'u', superAdmin: false });
    mockAccountPage.mockResolvedValue({
      shell: {
        identity: {
          email: 'owner@example.test',
          superAdmin: false,
          workspace: null,
          workspaces: [],
        },
      },
    });
    await AdminPage({
      searchParams: Promise.resolve({ section: 'limits' }),
    });
    expect(mockLoader).not.toHaveBeenCalled();
    const before = await adminRow();
    expect(
      await save({ section: 'advanced', values: { X_MAX_RESULTS: '50' } }),
    ).toEqual({ status: 'forbidden' });
    expect(mockWrite).not.toHaveBeenCalled();
    expect(await adminRow()).toEqual(before);
  });

  it('loads admin data for a super admin', async () => {
    mockRequireActor.mockResolvedValue({ userId: 'u', superAdmin: true });
    mockAccountPage.mockResolvedValue({
      shell: {
        identity: {
          email: 'super-admin@example.test',
          superAdmin: true,
          workspace: null,
          workspaces: [],
        },
      },
    });
    mockLoader.mockResolvedValue({
      section: 'workspaces',
      rows: [],
    } satisfies AdminData);
    await AdminPage({ searchParams: Promise.resolve({}) });
    expect(mockLoader).toHaveBeenCalledWith('workspaces');
  });
});

describe('saveAdminAction', () => {
  it('writes nothing with a wrong password or a stale revision', async () => {
    const before = await adminRow();
    expect(
      await save(
        { section: 'advanced', values: { X_MAX_RESULTS: '50' } },
        'wrong-password',
      ),
    ).toEqual({ status: 'password' });
    expect(mockWrite).not.toHaveBeenCalled();
    expect(
      await saveAdminAction(
        { section: 'advanced', values: { X_MAX_RESULTS: '50' } },
        password,
        before.revision - 1,
        false,
      ),
    ).toEqual({ status: 'conflict' });
    expect(await adminRow()).toEqual(before);
  });

  it('names invalid and unknown keys without writing', async () => {
    const before = await adminRow();
    expect(
      await save({ section: 'advanced', values: { DATABASE_URL: 'x' } }),
    ).toEqual({ status: 'invalid', keys: ['DATABASE_URL'] });
    expect(
      await save({
        section: 'advanced',
        values: { OUTPUT_REQUEST_TIMEOUT_MS: 'soon' },
      }),
    ).toEqual({ status: 'invalid', keys: ['OUTPUT_REQUEST_TIMEOUT_MS'] });
    expect(await adminRow()).toEqual(before);
  });

  it('saves one advanced group without touching other values, and ignores an unchanged save', async () => {
    expect(
      await save({ section: 'prices', values: { X_PRICE_PER_POST_READ: '0' } }),
    ).toEqual({ status: 'ok' });
    expect(
      await save({ section: 'advanced', values: { X_MAX_RESULTS: '50' } }),
    ).toEqual({ status: 'ok' });
    const saved = await adminRow();
    expect(JSON.parse(saved.value)).toMatchObject({
      values: { X_PRICE_PER_POST_READ: '0', X_MAX_RESULTS: '50' },
    });
    expect(
      await save({ section: 'advanced', values: { X_MAX_RESULTS: '50' } }),
    ).toEqual({ status: 'ok' });
    expect((await adminRow()).revision).toBe(saved.revision);
  });

  it('keeps the system email password sealed and kept on a blank save', async () => {
    const email = {
      host: 'smtp.invented.test',
      port: '587',
      user: 'ops',
      from: 'ops@invented.test',
    };
    expect(
      await save({
        section: 'system-email',
        email,
        password: 'invented-smtp-password',
      }),
    ).toEqual({ status: 'ok' });
    const sealed = await adminRow();
    expect(sealed.value).not.toContain('invented-smtp-password');
    expect(sealed.secrets).not.toBeNull();
    expect(
      await save({
        section: 'system-email',
        email: { ...email, from: 'alerts@invented.test' },
        password: '',
      }),
    ).toEqual({ status: 'ok' });
    expect((await adminRow()).secrets).toBe(sealed.secrets);
  });

  it('asks before turning off a pack in use, then keeps the projects’ pack codes', async () => {
    await save({ section: 'packs', available: ['ng'] });
    await db.insert(projects).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'payments',
      packs: ['ng'],
    });
    const before = await adminRow();
    expect(await save({ section: 'packs', available: [] })).toEqual({
      status: 'confirm',
      impact: { kind: 'packs', projects: 1 },
    });
    expect(await adminRow()).toEqual(before);
    expect(
      await save({ section: 'packs', available: [] }, password, true),
    ).toEqual({ status: 'ok' });
    const [project] = await db.select({ packs: projects.packs }).from(projects);
    expect(project?.packs).toEqual(['ng']);
    expect(JSON.parse((await adminRow()).value)).toMatchObject({
      values: { REGION_PACKS: '' },
    });
  });

  it.each([
    ['a string', 'true'],
    ['an object', { yes: true }],
  ])(
    'refuses %s as the acknowledgement before any impact check, proof or write',
    async (label, acknowledgement) => {
      const prove = vi.spyOn(accounts, 'proveStepUp');
      const before = await adminRow();
      try {
        expect(
          await saveAdminAction(
            {
              section: 'limits',
              limits: { X_MONTHLY_CAP_MAX_USD: '50' },
              jevModels: null,
            },
            password,
            before.revision,
            acknowledgement,
          ),
        ).toEqual({ status: 'invalid', keys: [] });
        expect(mockImpact, label).not.toHaveBeenCalled();
        expect(prove).not.toHaveBeenCalled();
        expect(mockWrite).not.toHaveBeenCalled();
        expect(await adminRow()).toEqual(before);
      } finally {
        prove.mockRestore();
      }
    },
  );

  it('asks before lowering a limit in use', async () => {
    await db.insert(projects).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Capped',
      description: 'd',
      xCapUsd: 80,
    });
    const before = await adminRow();
    expect(
      await save({
        section: 'limits',
        limits: { X_MONTHLY_CAP_MAX_USD: '50' },
        jevModels: null,
      }),
    ).toEqual({
      status: 'confirm',
      impact: {
        kind: 'limits',
        counts: {
          workspaces: 0,
          projects: 1,
          sources: 0,
          unavailableModels: 0,
        },
      },
    });
    expect(await adminRow()).toEqual(before);
  });
});
