import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  loadBootstrapConfig,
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
import { asc, eq } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { saveSettingsTabAction } from '../lib/settings/saveSettingsTabAction.ts';
import { startListeningAction } from '../lib/setup/startListeningAction.ts';
import type { LiveSources, SettingsTabForm } from '../lib/types.ts';

const { mockConfirmAdminPassword, mockServerDb } = vi.hoisted(() => ({
  mockConfirmAdminPassword: vi.fn<(password: string) => Promise<boolean>>(),
  mockServerDb: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionOrigin.ts', () => import('./fakes/actionOrigin.ts'));
vi.mock('../lib/auth/actionScope.ts', () => import('./fakes/actionScope.ts'));
vi.mock('../lib/auth/pageScope.ts', () => import('./fakes/pageScope.ts'));
vi.mock('../lib/auth/recheckScope.ts', () => import('./fakes/recheckScope.ts'));
vi.mock('../lib/auth/confirmAccountPassword.ts', () => ({
  confirmAccountPassword: mockConfirmAdminPassword,
}));
vi.mock('../lib/projects/selectProject.ts', () => ({
  selectProject: () => Promise.resolve(true),
}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: () => loadBootstrapConfig(process.env),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverPacks.ts', () => ({
  serverPacks: () => Promise.resolve([]),
}));

const { projects, sources, workspaceSettings } = schema;
const KEY = randomBytes(32).toString('base64');
const FEED_A = 'https://a.example/feed.xml';
const FEED_B = 'https://b.example/feed.xml';
const FEED_C = 'https://c.example/feed.xml';
const BLOCKED_MS = 200;

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;

function choices(overrides: Partial<LiveSources> = {}): LiveSources {
  return {
    listen: {
      x: false,
      reddit: false,
      github: false,
      bluesky: false,
      hn: false,
      lobsters: false,
    },
    rss: [],
    xPollIntervalMinutes: null,
    xConsent: false,
    ...overrides,
  };
}

async function revision() {
  const [row] = await db.select().from(workspaceSettings);
  return row?.revision ?? 0;
}

async function save(
  overrides: Partial<SettingsTabForm> = {},
  id = projectId,
): Promise<string> {
  return saveSettingsTabAction(id, {
    revision: await revision(),
    password: null,
    set: {},
    clear: [],
    sources: choices(),
    ...overrides,
  });
}

async function rows(id = projectId) {
  return db
    .select()
    .from(sources)
    .where(eq(sources.projectId, id))
    .orderBy(asc(sources.type));
}

async function newProject(draft: boolean) {
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'Payments',
      keywords: ['Zuripay'],
      draft,
    })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('project was not created');
  return project.id;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
  await initializeSettings(db, { ...testEnv(), ENCRYPTION_KEY: KEY });
});

beforeEach(async () => {
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  await db.delete(workspaceSettings);
  await db.delete(projects);
  mockConfirmAdminPassword.mockReset();
  mockConfirmAdminPassword.mockResolvedValue(true);
  projectId = await newProject(false);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.$client.end();
  await testDb.drop();
});

describe('saveSettingsTabAction sources', () => {
  it('turns a source off and back on, keeping its row and cursor', async () => {
    const [hn] = await db
      .insert(sources)
      .values({ projectId, type: 'hn', cursor: 'c1', pollIntervalMinutes: 15 })
      .returning();
    expect(await save()).toBe('ok');
    expect(await rows()).toEqual([
      expect.objectContaining({ id: hn?.id, enabled: false, cursor: 'c1' }),
    ]);
    expect(
      await save({
        sources: choices({ listen: { ...choices().listen, hn: true } }),
      }),
    ).toBe('ok');
    expect(await rows()).toEqual([
      expect.objectContaining({
        id: hn?.id,
        enabled: true,
        cursor: 'c1',
        pollIntervalMinutes: 15,
      }),
    ]);
  });

  it('matches RSS rows by URL and leaves feeds the form did not send', async () => {
    await db.insert(sources).values([
      {
        projectId,
        type: 'rss',
        config: { url: FEED_A },
        pollIntervalMinutes: 30,
      },
      {
        projectId,
        type: 'rss',
        config: { url: FEED_B },
        pollIntervalMinutes: 30,
      },
    ]);
    expect(
      await save({
        sources: choices({
          rss: [
            { url: FEED_A, on: false },
            { url: FEED_C, on: true },
            { url: FEED_C, on: true },
          ],
        }),
        password: 'right',
      }),
    ).toBe('ok');
    const feeds = (await rows()).map((row) => [row.config.url, row.enabled]);
    expect(feeds).toHaveLength(3);
    expect(feeds).toEqual(
      expect.arrayContaining([
        [FEED_A, false],
        [FEED_B, true],
        [FEED_C, true],
      ]),
    );
  });

  it('refuses to turn on a source without credentials, writing nothing', async () => {
    expect(
      await save({
        sources: choices({
          listen: { ...choices().listen, github: true, hn: true },
        }),
      }),
    ).toBe('credentials');
    expect(await rows()).toEqual([]);
  });

  it('never turns a source on just because its key was added', async () => {
    expect(
      await save({ set: { GITHUB_TOKEN: 'gh-token' }, password: 'right' }),
    ).toBe('ok');
    expect(await rows()).toEqual([]);
  });

  it('needs paid-start consent before X starts polling', async () => {
    expect(
      await save({ set: { X_BEARER_TOKEN: 'x-token' }, password: 'right' }),
    ).toBe('ok');
    const xOn = { ...choices().listen, x: true };
    expect(await save({ sources: choices({ listen: xOn }) })).toBe('x-consent');
    expect(await rows()).toEqual([]);
    expect(
      await save({
        sources: choices({
          listen: xOn,
          xConsent: true,
          xPollIntervalMinutes: 60,
        }),
      }),
    ).toBe('ok');
    expect(await rows()).toEqual([
      expect.objectContaining({
        type: 'x',
        enabled: true,
        pollIntervalMinutes: 60,
      }),
    ]);
  });

  it('refuses an X interval below the operator floor, with or without a key change', async () => {
    expect(
      await save({ set: { X_BEARER_TOKEN: 'x-token' }, password: 'right' }),
    ).toBe('ok');
    const [before] = await db.select().from(schema.instanceSettings);
    if (before === undefined) throw new Error('settings were not imported');
    await db.update(schema.instanceSettings).set({
      value: JSON.stringify({
        values: {},
        limits: { POLL_INTERVAL_FLOOR_MINUTES: 40 },
      }),
    });
    try {
      const xOn = choices({
        listen: { ...choices().listen, x: true },
        xConsent: true,
        xPollIntervalMinutes: 35,
      });
      expect(await save({ sources: xOn })).toBe('limit');
      expect(
        await save({
          set: { GITHUB_TOKEN: 'gh-token' },
          password: 'right',
          sources: xOn,
        }),
      ).toBe('limit');
      expect(await rows()).toEqual([]);
    } finally {
      await db.update(schema.instanceSettings).set({ value: before.value });
    }
  });

  it('pins an explicit X interval equal to the default, keeps it through default changes and unrelated saves, and resets on null', async () => {
    expect(
      await save({ set: { X_BEARER_TOKEN: 'x-token' }, password: 'right' }),
    ).toBe('ok');
    const listen = { ...choices().listen, x: true };
    expect(
      await save({
        sources: choices({ listen, xConsent: true, xPollIntervalMinutes: 30 }),
      }),
    ).toBe('ok');
    const xRow = async () =>
      (await rows()).find((row) => row.type === 'x')?.pollIntervalMinutes;
    expect(await xRow()).toBe(30);
    expect(
      await writeSettings(
        db,
        testEnv({ ENCRYPTION_KEY: KEY }),
        DEFAULT_WORKSPACE_ID,
        {
          set: { X_POLL_INTERVAL_MINUTES: '60' },
          clear: [],
          revision: await revision(),
        },
        new Date(),
        { authorize: () => Promise.resolve(true) },
      ),
    ).toBe('ok');
    expect(await xRow()).toBe(30);
    expect(
      await save({
        sources: choices({
          listen: { ...listen, hn: true },
          xPollIntervalMinutes: 30,
        }),
      }),
    ).toBe('ok');
    expect(await xRow()).toBe(30);
    expect(
      await save({ sources: choices({ listen, xPollIntervalMinutes: null }) }),
    ).toBe('ok');
    expect(await xRow()).toBeNull();
    expect(
      await save({
        sources: choices({
          listen: { ...listen, hn: true },
          xPollIntervalMinutes: null,
        }),
      }),
    ).toBe('ok');
    expect(await xRow()).toBeNull();
  });

  it('keeps an unchanged X interval below a raised floor', async () => {
    expect(
      await save({ set: { X_BEARER_TOKEN: 'x-token' }, password: 'right' }),
    ).toBe('ok');
    const listen = { ...choices().listen, x: true };
    expect(
      await save({
        sources: choices({ listen, xConsent: true, xPollIntervalMinutes: 30 }),
      }),
    ).toBe('ok');
    const [before] = await db.select().from(schema.instanceSettings);
    if (before === undefined) throw new Error('settings were not imported');
    await db.update(schema.instanceSettings).set({
      value: JSON.stringify({
        values: {},
        limits: { POLL_INTERVAL_FLOOR_MINUTES: 40 },
      }),
    });
    try {
      expect(
        await save({
          sources: choices({
            listen: { ...listen, hn: true },
            xPollIntervalMinutes: 30,
          }),
        }),
      ).toBe('ok');
      expect(
        (await rows()).find((row) => row.type === 'x')?.pollIntervalMinutes,
      ).toBe(30);
    } finally {
      await db.update(schema.instanceSettings).set({ value: before.value });
    }
  });

  it('writes neither keys nor sources when the password is wrong', async () => {
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(
      await save({
        set: { GITHUB_TOKEN: 'gh-token' },
        password: 'wrong',
        sources: choices({ listen: { ...choices().listen, hn: true } }),
      }),
    ).toBe('password');
    expect(await rows()).toEqual([]);
    expect(await revision()).toBe(0);
  });
});

describe('split Connections, Sources, Brief and Email saves', () => {
  const githubOn = () =>
    choices({ listen: { ...choices().listen, github: true } });

  async function stored() {
    const settings = await readSettings(db, KEY, DEFAULT_WORKSPACE_ID);
    return settings.status === 'ok'
      ? { ...settings.options, ...settings.secrets }
      : {};
  }

  it('turns a source on only through an explicit Sources save after its key is saved', async () => {
    expect(
      await save({
        set: { GITHUB_TOKEN: 'gh-token' },
        password: 'right',
        sources: null,
      }),
    ).toBe('ok');
    expect(await rows()).toEqual([]);
    expect(await save({ sources: githubOn() })).toBe('ok');
    expect(await rows()).toEqual([
      expect.objectContaining({ type: 'github', enabled: true }),
    ]);
  });

  it('cannot turn a source on after its key save was refused', async () => {
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(
      await save({
        set: { GITHUB_TOKEN: 'gh-token' },
        password: 'wrong',
        sources: null,
      }),
    ).toBe('password');
    expect(await save({ sources: githubOn() })).toBe('credentials');
    expect(await rows()).toEqual([]);
  });

  it('keeps the other sections’ keys, sources and schedule on each save', async () => {
    await save({
      set: { X_BEARER_TOKEN: 'x-token', GITHUB_TOKEN: 'gh-token' },
      password: 'right',
      sources: null,
    });
    await save({ sources: githubOn() });
    expect(
      await save({
        set: { SMTP_HOST: 'smtp.example.com' },
        password: 'right',
        sources: null,
      }),
    ).toBe('ok');
    expect(
      await save({
        sources: null,
        brief: {
          useDefault: false,
          schedule: { time: '07:15', timezone: 'UTC', quietDay: 'send' },
        },
      }),
    ).toBe('ok');
    expect(await save({ sources: githubOn() })).toBe('ok');
    expect(await stored()).toMatchObject({
      X_BEARER_TOKEN: 'x-token',
      GITHUB_TOKEN: 'gh-token',
      SMTP_HOST: 'smtp.example.com',
    });
    expect(await rows()).toEqual([
      expect.objectContaining({ type: 'github', enabled: true }),
    ]);
    const [project] = await db
      .select({ time: projects.briefTime })
      .from(projects)
      .where(eq(projects.id, projectId));
    expect(project?.time).toBe('07:15');
  });
});

describe('new feed addresses', () => {
  const addC = choices({
    listen: { ...choices().listen, hn: true },
    rss: [{ url: FEED_C, on: true }],
  });

  it('need the admin password, and nothing is written without it', async () => {
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(await save({ sources: addC, password: 'wrong' })).toBe('password');
    expect(await save({ sources: addC })).toBe('password');
    expect(await rows()).toEqual([]);
    expect(await revision()).toBe(0);
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(await save({ sources: addC, password: 'right' })).toBe('ok');
    expect((await rows()).map((row) => row.type)).toEqual(['hn', 'rss']);
  });

  it('are not needed to turn a saved feed off and on', async () => {
    const [feed] = await db
      .insert(sources)
      .values({
        projectId,
        type: 'rss',
        config: { url: FEED_A },
        cursor: 'c1',
        pollIntervalMinutes: 30,
      })
      .returning();
    for (const on of [false, true])
      expect(
        await save({ sources: choices({ rss: [{ url: FEED_A, on }] }) }),
      ).toBe('ok');
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
    expect(await rows()).toEqual([
      expect.objectContaining({ id: feed?.id, cursor: 'c1', enabled: true }),
    ]);
  });

  it('are new for this project even when another project has the URL', async () => {
    const otherId = await newProject(false);
    await db.insert(sources).values({
      projectId: otherId,
      type: 'rss',
      config: { url: FEED_A },
      pollIntervalMinutes: 30,
    });
    expect(
      await save({ sources: choices({ rss: [{ url: FEED_A, on: true }] }) }),
    ).toBe('password');
    expect(await rows()).toEqual([]);
  });

  it('share one password check with key changes in the same save', async () => {
    expect(
      await save({
        set: { GITHUB_TOKEN: 'gh-token' },
        password: 'right',
        sources: addC,
      }),
    ).toBe('ok');
    expect(mockConfirmAdminPassword).toHaveBeenCalledTimes(1);
  });

  it('need the password when there is no encryption key', async () => {
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect(await save({ sources: addC })).toBe('password');
    expect(await rows()).toEqual([]);
    expect(await save({ sources: addC, password: 'right' })).toBe('ok');
  });
});

describe('brief schedule', () => {
  const custom = {
    useDefault: false,
    schedule: {
      time: '09:30',
      timezone: 'Africa/Lagos',
      quietDay: 'skip' as const,
    },
  };

  async function schedule() {
    const [row] = await db
      .select({
        time: projects.briefTime,
        zone: projects.briefTimezone,
        quiet: projects.briefQuietDay,
      })
      .from(projects)
      .where(eq(projects.id, projectId));
    return row;
  }

  it('saves a custom schedule with the session, and clears it back to the workspace default', async () => {
    expect(await save({ sources: null, brief: custom })).toBe('ok');
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
    expect(await schedule()).toEqual({
      time: '09:30',
      zone: 'Africa/Lagos',
      quiet: 'skip',
    });
    expect(
      await save({ sources: null, brief: { ...custom, useDefault: true } }),
    ).toBe('ok');
    expect(await schedule()).toEqual({ time: null, zone: null, quiet: null });
  });

  it('refuses a time zone outside the list', async () => {
    expect(
      await save({
        sources: null,
        brief: {
          ...custom,
          schedule: { ...custom.schedule, timezone: 'Mars/Olympus' },
        },
      }),
    ).toBe('invalid');
    expect(await schedule()).toEqual({ time: null, zone: null, quiet: null });
  });

  it('writes neither email settings nor the schedule when the password is wrong', async () => {
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(
      await save({
        set: { SMTP_HOST: 'smtp.example.com' },
        password: 'wrong',
        sources: null,
        brief: custom,
      }),
    ).toBe('password');
    expect(await schedule()).toEqual({ time: null, zone: null, quiet: null });
    expect(await revision()).toBe(0);
  });
});

describe('clearing the saved X token', () => {
  it('turns X off on every project and keeps the cursors', async () => {
    expect(
      await save({ set: { X_BEARER_TOKEN: 'x-token' }, password: 'right' }),
    ).toBe('ok');
    const otherId = await newProject(false);
    await db.insert(sources).values([
      { projectId, type: 'x', cursor: '100', pollIntervalMinutes: 30 },
      { projectId: otherId, type: 'x', cursor: '200', pollIntervalMinutes: 30 },
    ]);
    expect(await save({ clear: ['X_BEARER_TOKEN'], password: 'right' })).toBe(
      'ok',
    );
    const xRows = await db.select().from(sources).where(eq(sources.type, 'x'));
    expect(xRows.map((row) => [row.cursor, row.enabled]).sort()).toEqual([
      ['100', false],
      ['200', false],
    ]);
  });

  it('makes a Start listening that arrives during the clear wait, then refuse X', async () => {
    expect(
      await save({ set: { X_BEARER_TOKEN: 'x-token' }, password: 'right' }),
    ).toBe('ok');
    const draftId = await newProject(true);
    await db.insert(sources).values({
      projectId: draftId,
      type: 'x',
      enabled: false,
      pollIntervalMinutes: 30,
    });
    const release: ((confirmed: boolean) => void)[] = [];
    const entered = new Promise<void>((signal) => {
      mockConfirmAdminPassword.mockImplementation(
        () =>
          new Promise<boolean>((resolve) => {
            release.push(resolve);
            signal();
          }),
      );
    });
    const clearing = save({ clear: ['X_BEARER_TOKEN'], password: 'right' });
    await entered;
    const starting = startListeningAction(draftId, true);
    await delay(BLOCKED_MS);
    release.forEach((open) => {
      open(true);
    });
    expect(await clearing).toBe('ok');
    expect(await starting).toBe('x-unavailable');
    expect(await rows(draftId)).toEqual([
      expect.objectContaining({ type: 'x', enabled: false }),
    ]);
  });
});
