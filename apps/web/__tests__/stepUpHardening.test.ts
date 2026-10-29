import { randomBytes, randomUUID } from 'node:crypto';

import {
  ACCOUNT_SESSION_MS,
  DEFAULT_WORKSPACE_ID,
  createAccounts,
  createDb,
  createPasswordHasher,
  createRedis,
  loadBootstrapConfig,
  readSettings,
  runMigrations,
  schema,
  type Db,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { addRoute } from '@openlisten/outputs';
import { eq } from 'drizzle-orm';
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
import { editCapAction } from '../lib/budget/actions/editCapAction.ts';
import { saveConnectionsAction } from '../lib/connections/actions/saveConnectionsAction.ts';
import { saveCostAction } from '../lib/cost/actions/saveCostAction.ts';
import { SESSION_COOKIE } from '../lib/constants.ts';
import { saveRouteAction } from '../lib/routes/actions/saveRouteAction.ts';
import { saveRoutesAction } from '../lib/routes/actions/saveRoutesAction.ts';
import { saveDefaultsAction } from '../lib/settings/actions/saveDefaultsAction.ts';
import { testRouteAction } from '../lib/routes/actions/testRouteAction.ts';
import { testSavedRouteAction } from '../lib/routes/actions/testSavedRouteAction.ts';
import { saveSettingsTabAction } from '../lib/settings/actions/saveSettingsTabAction.ts';
import {
  holdProjectRow,
  holdSettingsLock,
  untilWaitingOnLock,
} from './fakes/settingsLock.ts';
import type * as Constants from '../lib/constants.ts';

const {
  mockDb,
  mockAccounts,
  mockConfig,
  mockJar,
  mockTenancy,
  mockSendDigest,
  events,
} = vi.hoisted(() => ({
  mockDb: vi.fn(),
  mockAccounts: vi.fn(),
  mockConfig: vi.fn(),
  mockJar: new Map<string, string>(),
  mockTenancy: vi.fn(() => false),
  mockSendDigest: vi.fn(),
  events: [] as string[],
}));

const { routeTestsKey } = vi.hoisted(() => ({
  routeTestsKey: `web:route-tests:test:${globalThis.crypto.randomUUID()}`,
}));
vi.mock('../lib/constants.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Constants>()),
  ROUTE_TESTS_KEY: routeTestsKey,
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
vi.mock('@openlisten/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/core')>()),
  tenancyEnabled: mockTenancy,
}));
vi.mock('../../../packages/core/src/accounts/tenancyEnabled.ts', () => ({
  tenancyEnabled: mockTenancy,
}));
vi.mock('@openlisten/outputs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/outputs')>()),
  sendDigest: mockSendDigest,
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockDb }));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({ serverConfig: mockConfig }));

const { memberships, projects, routes, sessions, sources, users } = schema;
const KEY = randomBytes(32).toString('base64');
const PASSWORD = 'invented-step-up-password';
const WEBHOOK = {
  kind: 'webhook' as const,
  url: 'https://hook.example/in',
  secret: 'w'.repeat(32),
};
const config = loadBootstrapConfig();
const redis = createRedis(config.REDIS_URL);
const namespace = `test:web-step-up:${randomUUID()}`;

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;
let hash: string;
let projectId: string;
let accounts: ReturnType<typeof createAccounts>;

async function person(role: 'owner' | 'admin' | 'member', superAdmin = true) {
  const [user] = await db
    .insert(users)
    .values({
      email: `${role}-${randomUUID()}@example.test`,
      passwordHash: hash,
      passwordChangedAt: new Date(),
      superAdmin,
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
  mockJar.set(SESSION_COOKIE, token);
  return user.id;
}

async function caps() {
  const [row] = await db
    .select({ x: projects.xCapUsd })
    .from(projects)
    .where(eq(projects.id, projectId));
  return row;
}

async function storedKeys() {
  const settings = await readSettings(db, KEY, DEFAULT_WORKSPACE_ID);
  if (settings.status !== 'ok') throw new Error(settings.status);
  return { ...settings.options, ...settings.secrets };
}

async function revision() {
  const [row] = await db.select().from(schema.workspaceSettings);
  return row?.revision ?? 0;
}

const LOSSES: [string, (userId: string) => Promise<void>][] = [
  [
    'a changed password',
    async (userId) => {
      await db
        .update(users)
        .set({ passwordHash: 'replaced' })
        .where(eq(users.id, userId));
    },
  ],
  [
    'a demotion',
    async (userId) => {
      await db
        .update(memberships)
        .set({ role: 'member' })
        .where(eq(memberships.userId, userId));
    },
  ],
  [
    'a removal',
    async (userId) => {
      await db.delete(memberships).where(eq(memberships.userId, userId));
    },
  ],
  [
    'a revoked session',
    async (userId) => {
      await db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(eq(sessions.userId, userId));
    },
  ],
];

beforeAll(async () => {
  database = await createTestDatabase();
  await runMigrations(database.url);
  db = createDb(database.url);
  const transaction = db.transaction.bind(db);
  vi.spyOn(db, 'transaction').mockImplementation((...args) => {
    events.push('transaction');
    return transaction(...args);
  });
  await initializeSettings(db, testEnv({ ENCRYPTION_KEY: KEY }));
  hash = await createPasswordHasher().hash(PASSWORD);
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
  mockTenancy.mockReturnValue(false);
  mockSendDigest.mockReset();
  mockSendDigest.mockResolvedValue(undefined);
  events.length = 0;
  const real = createAccounts({ db, redis, now: () => new Date(), namespace });
  accounts = real;
  mockAccounts.mockReturnValue({
    ...real,
    proveStepUp: async (...args: Parameters<typeof real.proveStepUp>) => {
      events.push('prove');
      return real.proveStepUp(...args);
    },
  });
  mockDb.mockReturnValue(db);
  await db.delete(projects);
  await db.delete(users);
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Payments',
      draft: false,
    })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('No project');
  projectId = project.id;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
  const owned = await redis.keys(`${routeTestsKey}*`);
  if (owned.length > 0) await redis.del(...owned);
  await redis.quit();
  await db.$client.end();
  await database.drop();
});

describe('the step-up gate on cap edits', () => {
  it('lowers a cap with no password and proves before any transaction on a raise', async () => {
    await person('owner');
    expect(await editCapAction(projectId, 'x', 4, null)).toBe('ok');
    expect(events).not.toContain('prove');
    events.length = 0;
    expect(await editCapAction(projectId, 'x', 40, 'wrong-password')).toBe(
      'password',
    );
    expect(await caps()).toEqual({ x: 4 });
    expect(await editCapAction(projectId, 'x', 40, PASSWORD)).toBe('ok');
    expect(events.indexOf('prove')).toBeLessThan(
      events.lastIndexOf('transaction'),
    );
    expect(await caps()).toEqual({ x: 40 });
  });

  it.each(LOSSES)(
    'refuses a raise after %s during the row wait, writing nothing',
    async (label, lose) => {
      const userId = await person('owner');
      const release = await holdProjectRow(database.url, projectId);
      const pending = editCapAction(projectId, 'x', 40, PASSWORD);
      await untilWaitingOnLock(db);
      await lose(userId);
      await release();
      expect(await pending, label).not.toBe('ok');
      expect(await caps()).toEqual({ x: null });
    },
  );

  it('raises after the row wait when the proof and role still hold', async () => {
    await person('owner');
    const release = await holdProjectRow(database.url, projectId);
    const pending = editCapAction(projectId, 'x', 40, PASSWORD);
    await untilWaitingOnLock(db);
    await release();
    expect(await pending).toBe('ok');
  });

  it('lets a non-super-admin admin prove their own password, and refuses a super admin outside the workspace', async () => {
    mockTenancy.mockReturnValue(true);
    await person('owner', false);
    expect(await editCapAction(projectId, 'x', 40, PASSWORD)).toBe('ok');
    const [stranger] = await db
      .insert(users)
      .values({
        email: `stranger-${randomUUID()}@example.test`,
        passwordHash: hash,
        passwordChangedAt: new Date(),
        superAdmin: true,
      })
      .returning();
    if (stranger === undefined) throw new Error('No user');
    const token = randomBytes(32).toString('base64url');
    await db.insert(sessions).values({
      userId: stranger.id,
      tokenDigest: accountDigest(token),
      expiresAt: new Date(Date.now() + ACCOUNT_SESSION_MS),
    });
    mockJar.set(SESSION_COOKIE, token);
    expect(await editCapAction(projectId, 'x', 60, PASSWORD)).not.toBe('ok');
    expect(await caps()).toEqual({ x: 40 });
  });
});

describe('the step-up gate on key and source saves', () => {
  it('refuses a key equal to the saved one without a password', async () => {
    await person('owner');
    expect(
      await saveConnectionsAction(projectId, {
        revision: await revision(),
        password: PASSWORD,
        set: { GITHUB_TOKEN: 'invented-gh' },
        clear: [],
        sources: { hn: true, lobsters: true, rss: [] },
      }),
    ).not.toBe('password');
    const before = await storedKeys();
    expect(
      await saveSettingsTabAction(projectId, {
        revision: await revision(),
        password: null,
        set: { GITHUB_TOKEN: 'invented-gh' },
        clear: [],
        sources: null,
        brief: null,
      }),
    ).toBe('password');
    expect(await storedKeys()).toEqual(before);
  });

  it.each(LOSSES)(
    'refuses a key and source save after %s during the settings wait, writing nothing',
    async (label, lose) => {
      const userId = await person('owner');
      const keysBefore = await storedKeys();
      const sourcesBefore = await db.select().from(sources);
      const release = await holdSettingsLock(
        database.url,
        DEFAULT_WORKSPACE_ID,
      );
      const pending = saveSettingsTabAction(projectId, {
        revision: await revision(),
        password: PASSWORD,
        set: { GITHUB_TOKEN: `invented-${randomUUID()}` },
        clear: [],
        sources: null,
        brief: null,
      });
      await untilWaitingOnLock(db);
      await lose(userId);
      await release();
      expect(await pending, label).not.toBe('ok');
      expect(await storedKeys()).toEqual(keysBefore);
      expect(await db.select().from(sources)).toEqual(sourcesBefore);
    },
  );
});

describe('the step-up gate after the project lock', () => {
  async function draftProject() {
    const [draft] = await db
      .insert(projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Draft',
        description: 'Invented draft',
        draft: true,
      })
      .returning({ id: projects.id });
    if (draft === undefined) throw new Error('no draft');
    return draft.id;
  }

  async function keyOnly(target: string, live: boolean) {
    const form = {
      revision: await revision(),
      password: PASSWORD,
      set: { GITHUB_TOKEN: `invented-${randomUUID()}` },
      clear: [],
    };
    return live
      ? saveSettingsTabAction(target, { ...form, sources: null, brief: null })
      : saveConnectionsAction(target, {
          ...form,
          sources: { hn: true, lobsters: true, rss: [] },
        });
  }

  it.each([
    ['live Settings', true],
    ['setup Connections', false],
  ])(
    'refuses a key-only %s save when the password changes during the project wait',
    async (label, live) => {
      const userId = await person('owner');
      const target = live ? projectId : await draftProject();
      try {
        const keysBefore = await storedKeys();
        const revisionBefore = await revision();
        const sourcesBefore = await db.select().from(sources);
        const release = await holdProjectRow(database.url, target);
        const pending = keyOnly(target, live);
        await untilWaitingOnLock(db);
        await db
          .update(users)
          .set({ passwordHash: 'replaced-during-the-wait' })
          .where(eq(users.id, userId));
        await release();
        expect(await pending, label).toBe('password');
        expect(await storedKeys()).toEqual(keysBefore);
        expect(await revision()).toBe(revisionBefore);
        expect(await db.select().from(sources)).toEqual(sourcesBefore);
      } finally {
        if (!live) await db.delete(projects).where(eq(projects.id, target));
      }
    },
  );

  it.each([
    ['live Settings', true],
    ['setup Connections', false],
  ])(
    'saves a key-only %s change after the project wait when the proof holds',
    async (label, live) => {
      await person('owner');
      const target = live ? projectId : await draftProject();
      try {
        const keysBefore = await storedKeys();
        const release = await holdProjectRow(database.url, target);
        const pending = keyOnly(target, live);
        await untilWaitingOnLock(db);
        await release();
        expect(await pending, label).toBe('ok');
        expect(await storedKeys()).not.toEqual(keysBefore);
      } finally {
        if (!live) await db.delete(projects).where(eq(projects.id, target));
      }
    },
  );
});

describe('the step-up gate on routes', () => {
  it('keeps the route when the session is revoked during the settings wait', async () => {
    const userId = await person('owner');
    const routeId = await addRoute(db, KEY, {
      projectId,
      name: null,
      match: {},
      output: WEBHOOK,
      briefs: true,
    });
    const release = await holdSettingsLock(database.url, DEFAULT_WORKSPACE_ID);
    const pending = saveRouteAction(
      projectId,
      { op: 'remove', id: routeId },
      PASSWORD,
    );
    await untilWaitingOnLock(db);
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(eq(sessions.userId, userId));
    await release();
    expect(await pending).not.toBe('ok');
    expect(await db.select({ id: routes.id }).from(routes)).toEqual([
      { id: routeId },
    ]);
  });

  it('sends no test message when the session is revoked after the proof', async () => {
    const userId = await person('owner');
    mockAccounts.mockReturnValue({
      ...accounts,
      proveStepUp: async (...args: Parameters<typeof accounts.proveStepUp>) => {
        const proof = await accounts.proveStepUp(...args);
        await db
          .update(sessions)
          .set({ revokedAt: new Date() })
          .where(eq(sessions.userId, userId));
        return proof;
      },
    });
    expect(await testRouteAction(projectId, WEBHOOK, PASSWORD)).not.toBe('ok');
    expect(mockSendDigest).not.toHaveBeenCalled();
  });
});

describe('the step-up gate on setup routes and setup cost', () => {
  async function draft() {
    const [row] = await db
      .insert(projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'Draft',
        description: 'Invented draft',
        draft: true,
      })
      .returning({ id: projects.id });
    if (row === undefined) throw new Error('no draft');
    return row.id;
  }

  it.each([
    ['a stale password', true],
    ['an unchanged password', false],
  ])(
    'decides a setup route addition after the project wait with %s',
    async (label, stale) => {
      const userId = await person('owner');
      const target = await draft();
      const release = await holdProjectRow(database.url, target);
      const pending = saveRoutesAction(target, {
        add: { name: '', match: {}, output: WEBHOOK, briefs: true },
        remove: [],
        password: PASSWORD,
      });
      await untilWaitingOnLock(db);
      if (stale)
        await db
          .update(users)
          .set({ passwordHash: 'replaced' })
          .where(eq(users.id, userId));
      await release();
      expect(await pending, label).toBe(stale ? 'password' : 'ok');
      expect(await db.select({ id: routes.id }).from(routes)).toHaveLength(
        stale ? 0 : 1,
      );
    },
  );

  it.each([
    ['a stale password', true],
    ['an unchanged password', false],
  ])(
    'decides a setup cap raise and interval change after the project wait with %s',
    async (label, stale) => {
      const userId = await person('owner');
      const target = await draft();
      await db
        .insert(sources)
        .values({ projectId: target, type: 'x', pollIntervalMinutes: 30 });
      const interval = async () => {
        const [row] = await db
          .select({ minutes: sources.pollIntervalMinutes })
          .from(sources)
          .where(eq(sources.projectId, target));
        return row?.minutes;
      };
      const cap = async () => {
        const [row] = await db
          .select({ x: projects.xCapUsd })
          .from(projects)
          .where(eq(projects.id, target));
        return row?.x;
      };
      const release = await holdProjectRow(database.url, target);
      const pending = saveCostAction(target, {
        xCapUsd: 40,
        llmBudgetUsd: null,
        pollIntervalMinutes: 60,
        password: PASSWORD,
      });
      await untilWaitingOnLock(db);
      if (stale)
        await db
          .update(users)
          .set({ passwordHash: 'replaced' })
          .where(eq(users.id, userId));
      await release();
      expect(await pending, label).toBe(stale ? 'password' : 'ok');
      expect(await cap()).toBe(stale ? null : 40);
      expect(await interval()).toBe(stale ? 30 : 60);
    },
  );

  it('lowers a setup cap with no password', async () => {
    await person('owner');
    const target = await draft();
    expect(
      await saveCostAction(target, {
        xCapUsd: 4,
        llmBudgetUsd: null,
        pollIntervalMinutes: null,
        password: null,
      }),
    ).toBe('ok');
    const [row] = await db
      .select({ x: projects.xCapUsd })
      .from(projects)
      .where(eq(projects.id, target));
    expect(row?.x).toBe(4);
  });
});

describe('fewer password prompts', () => {
  const tab = async (set: Record<string, string>, password: string | null) =>
    saveSettingsTabAction(projectId, {
      revision: await revision(),
      password,
      set,
      clear: [],
      sources: null,
      brief: null,
    });

  it('saves a routine setting with the session and never checks stale form text', async () => {
    await person('owner');
    expect(await tab({ SUMMARY_MIN_RELEVANCE: '70' }, 'stale-form-text')).toBe(
      'ok',
    );
    expect(events).not.toContain('prove');
    expect((await storedKeys()).SUMMARY_MIN_RELEVANCE).toBe('70');
  });

  it('never checks a password for a cap reduction or an unchanged sensitive value', async () => {
    await person('owner');
    expect(await tab({ BRIEF_TO: 'team@invented.example' }, PASSWORD)).toBe(
      'ok',
    );
    events.length = 0;
    expect(await tab({ BRIEF_TO: 'team@invented.example' }, 'stale')).toBe(
      'ok',
    );
    expect(
      await saveDefaultsAction(projectId, {
        revision: await revision(),
        password: 'stale',
        set: { X_MONTHLY_CAP_USD: '1' },
        clear: [],
      }),
    ).toBe('ok');
    expect(events).not.toContain('prove');
    expect((await storedKeys()).X_MONTHLY_CAP_USD).toBe('1');
  });

  it('asks once for a save that mixes a key with a routine setting', async () => {
    await person('owner');
    const before = await storedKeys();
    const mixed = { GITHUB_TOKEN: 'invented-gh', SUMMARY_MIN_RELEVANCE: '60' };
    expect(await tab(mixed, null)).toBe('password');
    expect(await storedKeys()).toEqual(before);
    expect(await tab(mixed, PASSWORD)).toBe('ok');
    expect(events.filter((event) => event === 'prove')).toHaveLength(1);
    expect(await storedKeys()).toMatchObject(mixed);
  });

  it('asks before writing when a routine value becomes a change during the settings wait', async () => {
    await person('owner');
    expect(await tab({ BRIEF_TO: 'team@invented.example' }, PASSWORD)).toBe(
      'ok',
    );
    events.length = 0;
    const release = await holdSettingsLock(
      database.url,
      DEFAULT_WORKSPACE_ID,
      async (tx) => {
        const [row] = await tx
          .select({ options: schema.workspaceSettings.options })
          .from(schema.workspaceSettings);
        await tx.update(schema.workspaceSettings).set({
          options: { ...row?.options, BRIEF_TO: 'other@invented.example' },
        });
      },
    );
    const pending = tab({ BRIEF_TO: 'team@invented.example' }, null);
    try {
      await untilWaitingOnLock(db);
    } finally {
      await release();
      await Promise.allSettled([pending]);
    }
    expect(await pending).toBe('password');
    expect(events).not.toContain('prove');
    expect((await storedKeys()).BRIEF_TO).toBe('other@invented.example');
  });

  it.each([
    ...LOSSES.slice(1),
    [
      'a super admin demotion before tenancy opens',
      async (userId: string) => {
        await db
          .update(users)
          .set({ superAdmin: false })
          .where(eq(users.id, userId));
      },
    ] as const,
  ])(
    'refuses a routine save after %s during the project wait, writing nothing',
    async (label, lose) => {
      const userId = await person('owner');
      const before = await storedKeys();
      const release = await holdProjectRow(database.url, projectId);
      const pending = tab({ SUMMARY_MIN_RELEVANCE: '55' }, null);
      try {
        await untilWaitingOnLock(db);
        await lose(userId);
      } finally {
        await release();
        await Promise.allSettled([pending]);
      }
      expect(await pending, label).not.toBe('ok');
      expect(await storedKeys()).toEqual(before);
    },
  );

  it('edits and removes a destination with the session, and asks for a new address', async () => {
    await person('owner');
    const id = await addRoute(db, KEY, {
      projectId,
      name: null,
      match: {},
      output: WEBHOOK,
      briefs: true,
    });
    const blank = { kind: 'webhook' as const, url: '', secret: '' };
    const edit = (output: typeof blank | typeof WEBHOOK) => ({
      op: 'update' as const,
      id,
      name: 'Inbox',
      match: {},
      briefs: true,
      output,
    });
    expect(await saveRouteAction(projectId, edit(blank), 'stale')).toBe('ok');
    expect(await saveRouteAction(projectId, edit({ ...WEBHOOK }), null)).toBe(
      'password',
    );
    expect(events).not.toContain('prove');
    expect(await saveRouteAction(projectId, { op: 'remove', id }, null)).toBe(
      'ok',
    );
    expect(await db.select().from(routes)).toEqual([]);
  });

  it('asks once for a setup batch that adds a destination and removes another', async () => {
    await person('owner');
    await db
      .update(projects)
      .set({ draft: true })
      .where(eq(projects.id, projectId));
    const old = await addRoute(db, KEY, {
      projectId,
      name: null,
      match: {},
      output: WEBHOOK,
      briefs: true,
    });
    const batch = {
      add: { name: '', match: {}, output: WEBHOOK, briefs: true },
      remove: [old],
    };
    expect(
      await saveRoutesAction(projectId, { ...batch, password: null }),
    ).toBe('password');
    expect(await db.select({ id: routes.id }).from(routes)).toEqual([
      { id: old },
    ]);
    expect(
      await saveRoutesAction(projectId, { ...batch, password: PASSWORD }),
    ).toBe('ok');
    expect(events.filter((event) => event === 'prove')).toHaveLength(1);
    expect(
      await saveRoutesAction(projectId, {
        add: null,
        remove: (await db.select({ id: routes.id }).from(routes)).map(
          (row) => row.id,
        ),
        password: null,
      }),
    ).toBe('ok');
    expect(await db.select().from(routes)).toEqual([]);
  });

  it('tests a saved destination with the session, but a posted address only with the password', async () => {
    await person('owner');
    const owned = await redis.keys(`${routeTestsKey}*`);
    if (owned.length > 0) await redis.del(...owned);
    const id = await addRoute(db, KEY, {
      projectId,
      name: null,
      match: {},
      output: WEBHOOK,
      briefs: true,
    });
    expect(await testRouteAction(projectId, WEBHOOK, null)).toBe('password');
    expect(mockSendDigest).not.toHaveBeenCalled();
    expect(await testSavedRouteAction(projectId, id)).toBe('ok');
    expect(events).not.toContain('prove');
    expect(mockSendDigest).toHaveBeenCalledOnce();
    expect(mockSendDigest.mock.calls[0]?.[0]).toEqual(WEBHOOK);
  });
});

describe('brief destinations after the project wait', () => {
  it.each([
    ...LOSSES.slice(1),
    [
      'a super admin demotion before tenancy opens',
      async (userId: string) => {
        await db
          .update(users)
          .set({ superAdmin: false })
          .where(eq(users.id, userId));
      },
    ] as const,
  ])(
    'writes no selection after %s during the project wait',
    async (label, lose) => {
      const userId = await person('owner');
      const id = await addRoute(db, KEY, {
        projectId,
        name: null,
        match: {},
        output: WEBHOOK,
        briefs: true,
      });
      const form = {
        revision: await revision(),
        password: null,
        set: {},
        clear: [],
        sources: null,
        brief: null,
        briefRoutes: { selected: [], shown: [id] },
      };
      const hold = await holdProjectRow(database.url, projectId);
      const released = { done: false };
      const release = async () => {
        if (released.done) return;
        released.done = true;
        await hold();
      };
      const started: Promise<unknown>[] = [];
      let outcome: unknown;
      try {
        const pending = saveSettingsTabAction(projectId, form);
        started.push(pending);
        await untilWaitingOnLock(db);
        await lose(userId);
        await release();
        outcome = await pending;
      } finally {
        await release();
        await Promise.allSettled(started);
      }
      expect(outcome, label).not.toBe('ok');
      expect(await db.select({ briefs: routes.briefs }).from(routes)).toEqual([
        { briefs: true },
      ]);
    },
  );
});
