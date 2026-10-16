import { randomBytes, randomUUID } from 'node:crypto';

import {
  ACCOUNT_SESSION_MS,
  DEFAULT_WORKSPACE_ID,
  createAccounts,
  createDb,
  createPasswordHasher,
  createRedis,
  loadBootstrapConfig,
  lockSettings,
  readSettings,
  runMigrations,
  schema,
  writeSettings,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { eq, sql } from 'drizzle-orm';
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

import { accountDigest } from '../../../packages/core/src/accounts/accountDigest.ts';
import { SESSION_COOKIE } from '../lib/constants.ts';
import { saveDefaultsAction } from '../lib/settings/saveDefaultsAction.ts';
import { saveSettingsTabAction } from '../lib/settings/saveSettingsTabAction.ts';
import type { DefaultsForm } from '../lib/types.ts';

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
    Promise.resolve(new Headers({ origin: 'http://localhost:3459' })),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockDb }));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));

const { instanceSettings, memberships, projects, sessions, users } = schema;
const KEY = randomBytes(32).toString('base64');
const PASSWORD = 'invented-defaults-password';
const config = loadBootstrapConfig();
const redis = createRedis(config.REDIS_URL);
const namespace = `test:web-defaults:${randomUUID()}`;
const waitingSchema = z.array(z.object({ waiting: z.number() }));
const allow = { authorize: () => Promise.resolve(true) };

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let hash: string;
let projectId: string;
let owner: { userId: string; token: string };

async function person(role: 'owner' | 'admin' | 'member') {
  const [user] = await db
    .insert(users)
    .values({
      email: `${role}-${randomUUID()}@example.test`,
      passwordHash: hash,
      passwordChangedAt: new Date(),
      operator: true,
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
  return { userId: user.id, token };
}

function signIn(token: string) {
  mockJar.set(SESSION_COOKIE, token);
}

async function revision() {
  const [row] = await db.select().from(schema.workspaceSettings);
  return row?.revision ?? 0;
}

async function stored() {
  const settings = await readSettings(db, KEY, DEFAULT_WORKSPACE_ID);
  if (settings.status !== 'ok') throw new Error(settings.status);
  return { ...settings.options, ...settings.secrets };
}

async function save(form: Partial<DefaultsForm>) {
  return saveDefaultsAction(projectId, {
    revision: await revision(),
    set: {},
    clear: [],
    password: null,
    ...form,
  });
}

async function operatorLimits(limits: Record<string, unknown>) {
  await db
    .update(instanceSettings)
    .set({ value: JSON.stringify({ values: {}, limits }) });
}

async function holdSettingsLock() {
  const holder = createDb(database.url);
  const signals = {
    locked: (): void => undefined,
    release: (): void => undefined,
  };
  const locked = new Promise<void>((resolve) => {
    signals.locked = resolve;
  });
  const release = new Promise<void>((resolve) => {
    signals.release = resolve;
  });
  const done = holder.transaction(async (tx) => {
    await lockSettings(tx, DEFAULT_WORKSPACE_ID);
    signals.locked();
    await release;
  });
  await locked;
  return async () => {
    signals.release();
    await done;
    await holder.$client.end();
  };
}

async function untilWaitingOnLock() {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const [row] = waitingSchema.parse(
      await db.execute(
        sql`select count(*)::int as waiting from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
      ),
    );
    if ((row?.waiting ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('The save never waited on the settings lock');
}

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  await initializeSettings(db, testEnv({ ENCRYPTION_KEY: KEY }));
  hash = await createPasswordHasher().hash(PASSWORD);
  mockDb.mockReturnValue(db);
  mockAccounts.mockReturnValue(
    createAccounts({ db, redis, now: () => new Date(), namespace }),
  );
  mockConfig.mockReturnValue({
    ...config,
    ENCRYPTION_KEY: KEY,
    APP_URL: 'http://localhost:3459',
    TRUSTED_PROXY: false,
  });
});

beforeEach(async () => {
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  mockJar.clear();
  await operatorLimits({});
  await db
    .update(schema.workspaceSettings)
    .set({ options: {} })
    .where(eq(schema.workspaceSettings.workspaceId, DEFAULT_WORKSPACE_ID));
  await db.delete(projects);
  await db.delete(users);
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Payments',
    })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('project was not created');
  projectId = project.id;
  owner = await person('owner');
  signIn(owner.token);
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

describe('saveDefaultsAction', () => {
  it('refuses keys outside the Defaults allowlist and writes nothing', async () => {
    const before = await revision();
    const smuggled: Record<string, string> = {
      LLM_PRICE_INPUT_PER_MTOK: '0',
      ANTHROPIC_API_KEY: 'invented',
    };
    expect(await save({ set: smuggled })).toBe('invalid');
    expect(await revision()).toBe(before);
  });

  it('saves a lower cap default and other fields with the session alone', async () => {
    expect(
      await save({ set: { X_MONTHLY_CAP_USD: '5', BRIEF_TIME: '07:00' } }),
    ).toBe('ok');
    expect(await stored()).toMatchObject({
      X_MONTHLY_CAP_USD: '5',
      BRIEF_TIME: '07:00',
    });
  });

  it('needs the password to raise a cap default, and refuses a member', async () => {
    expect(await save({ set: { LLM_MONTHLY_BUDGET_USD: '20' } })).toBe(
      'password',
    );
    expect(
      await save({
        set: { LLM_MONTHLY_BUDGET_USD: '20' },
        password: 'invented-wrong-password',
      }),
    ).toBe('password');
    expect(await stored()).not.toHaveProperty('LLM_MONTHLY_BUDGET_USD');
    const member = await person('member');
    signIn(member.token);
    expect(
      await save({ set: { LLM_MONTHLY_BUDGET_USD: '20' }, password: PASSWORD }),
    ).toBe('failed');
    signIn(owner.token);
    expect(
      await save({ set: { LLM_MONTHLY_BUDGET_USD: '20' }, password: PASSWORD }),
    ).toBe('ok');
    expect(await stored()).toMatchObject({ LLM_MONTHLY_BUDGET_USD: '20' });
  });

  it('treats clearing a lowered cap as a raise', async () => {
    expect(await save({ set: { X_MONTHLY_CAP_USD: '5' } })).toBe('ok');
    expect(await save({ clear: ['X_MONTHLY_CAP_USD'] })).toBe('password');
    expect(await stored()).toMatchObject({ X_MONTHLY_CAP_USD: '5' });
    expect(
      await save({ clear: ['X_MONTHLY_CAP_USD'], password: PASSWORD }),
    ).toBe('ok');
    expect(await stored()).not.toHaveProperty('X_MONTHLY_CAP_USD');
  });

  it('refuses values outside the instance limits and writes nothing', async () => {
    const before = await revision();
    expect(
      await save({ set: { X_MONTHLY_CAP_USD: '500' }, password: PASSWORD }),
    ).toBe('limit');
    await operatorLimits({ POLL_INTERVAL_FLOOR_MINUTES: 10 });
    expect(await save({ set: { POLL_INTERVAL_MINUTES: '6' } })).toBe('limit');
    expect(await revision()).toBe(before);
  });

  it('keeps keys saved by other sections and refuses a stale revision', async () => {
    await writeSettings(
      db,
      testEnv({ ENCRYPTION_KEY: KEY }),
      DEFAULT_WORKSPACE_ID,
      {
        set: { GITHUB_TOKEN: 'invented-token' },
        clear: [],
        revision: await revision(),
      },
      new Date(),
      allow,
    );
    expect(await save({ set: { BRIEF_MIN_RELEVANCE: '70' } })).toBe('ok');
    expect(await stored()).toMatchObject({
      GITHUB_TOKEN: 'invented-token',
      BRIEF_MIN_RELEVANCE: '70',
    });
    expect(
      await saveDefaultsAction(projectId, {
        revision: (await revision()) - 1,
        set: { BRIEF_MIN_RELEVANCE: '60' },
        clear: [],
        password: null,
      }),
    ).toBe('conflict');
  });
});

const AUTHORITY_LOSSES: [string, (userId: string) => Promise<void>][] = [
  [
    'a demoted admin',
    async (userId: string) => {
      await db
        .update(memberships)
        .set({ role: 'member' })
        .where(eq(memberships.userId, userId));
    },
  ],
  [
    'a removed admin',
    async (userId: string) => {
      await db.delete(memberships).where(eq(memberships.userId, userId));
    },
  ],
  [
    'a revoked session',
    async (userId: string) => {
      await db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(eq(sessions.userId, userId));
    },
  ],
];

describe('saveDefaultsAction under the settings lock', () => {
  it.each(AUTHORITY_LOSSES)(
    'rechecks authority after the lock wait and refuses %s',
    async (label, change) => {
      const admin = await person('admin');
      signIn(admin.token);
      const before = await stored();
      const release = await holdSettingsLock();
      const pending = save({ set: { BRIEF_TIME: '06:30' } });
      await untilWaitingOnLock();
      await change(admin.userId);
      await release();
      expect(await pending, label).not.toBe('ok');
      expect(await stored()).toEqual(before);
    },
  );

  it.each(AUTHORITY_LOSSES)(
    'refuses an empty save after %s, leaving X sources and settings alone',
    async (label, change) => {
      const [xSource] = await db
        .insert(schema.sources)
        .values({ projectId, type: 'x', enabled: true })
        .returning({ id: schema.sources.id });
      if (xSource === undefined) throw new Error('no source');
      try {
        const admin = await person('admin');
        signIn(admin.token);
        const before = await stored();
        const release = await holdSettingsLock();
        const pending = save({});
        await untilWaitingOnLock();
        await change(admin.userId);
        await release();
        expect(await pending, label).not.toBe('ok');
        expect(await stored()).toEqual(before);
        const [after] = await db
          .select({ enabled: schema.sources.enabled })
          .from(schema.sources)
          .where(eq(schema.sources.id, xSource.id));
        expect(after?.enabled).toBe(true);
      } finally {
        await db
          .delete(schema.sources)
          .where(eq(schema.sources.id, xSource.id));
      }
    },
  );

  it('stops X sources with no token on an empty save when authority holds', async () => {
    const [xSource] = await db
      .insert(schema.sources)
      .values({ projectId, type: 'x', enabled: true })
      .returning({ id: schema.sources.id });
    if (xSource === undefined) throw new Error('no source');
    try {
      const admin = await person('admin');
      signIn(admin.token);
      const release = await holdSettingsLock();
      const pending = save({});
      await untilWaitingOnLock();
      await release();
      expect(await pending).toBe('ok');
      const [after] = await db
        .select({ enabled: schema.sources.enabled })
        .from(schema.sources)
        .where(eq(schema.sources.id, xSource.id));
      expect(after?.enabled).toBe(false);
    } finally {
      await db.delete(schema.sources).where(eq(schema.sources.id, xSource.id));
    }
  });

  it('saves after the lock wait when authority still holds', async () => {
    const admin = await person('admin');
    signIn(admin.token);
    const release = await holdSettingsLock();
    const pending = save({ set: { BRIEF_TIME: '06:30' } });
    await untilWaitingOnLock();
    await release();
    expect(await pending).toBe('ok');
    expect(await stored()).toMatchObject({ BRIEF_TIME: '06:30' });
  });

  it('detects a raise from the locked operator snapshot, not a stale one', async () => {
    await operatorLimits({ X_MONTHLY_CAP_MAX_USD: 5 });
    expect(await save({ set: { X_MONTHLY_CAP_USD: '5' } })).toBe('ok');
    const release = await holdSettingsLock();
    const pending = save({ clear: ['X_MONTHLY_CAP_USD'] });
    await untilWaitingOnLock();
    await operatorLimits({ X_MONTHLY_CAP_MAX_USD: 10 });
    await release();
    expect(await pending).toBe('password');
    expect(await stored()).toMatchObject({ X_MONTHLY_CAP_USD: '5' });
    expect(
      await save({ clear: ['X_MONTHLY_CAP_USD'], password: PASSWORD }),
    ).toBe('ok');
    expect(await stored()).not.toHaveProperty('X_MONTHLY_CAP_USD');
  });
});

describe('a Jev model the operator stopped offering', () => {
  it('pauses unrelated saves until AI picks a supported model, keeping other values', async () => {
    expect(await save({ set: { BRIEF_TIME: '07:15' } })).toBe('ok');
    await operatorLimits({ JEV_MODELS: ['jev-2.0.0'] });
    expect(await save({ set: { BRIEF_MIN_RELEVANCE: '60' } })).not.toBe('ok');
    expect(await stored()).not.toHaveProperty('BRIEF_MIN_RELEVANCE');
    expect(
      await saveSettingsTabAction(projectId, {
        revision: await revision(),
        password: PASSWORD,
        set: { JEV_MODEL: 'jev-2.0.0' },
        clear: [],
        sources: null,
        brief: null,
      }),
    ).toBe('ok');
    expect(await save({ set: { BRIEF_MIN_RELEVANCE: '60' } })).toBe('ok');
    expect(await stored()).toMatchObject({
      BRIEF_TIME: '07:15',
      JEV_MODEL: 'jev-2.0.0',
      BRIEF_MIN_RELEVANCE: '60',
    });
  });
});
