import { randomBytes } from 'node:crypto';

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

import { addRoute } from '@openlisten/outputs';

import { saveSettingsTabAction } from '../lib/settings/actions/saveSettingsTabAction.ts';
import { startListeningAction } from '../lib/setup/startListeningAction.ts';
import { holdSettingsLock, untilWaitingOnLock } from './fakes/settingsLock.ts';
import type { LiveSources, SettingsTabForm } from '../lib/types.ts';

const { mockConfirmAdminPassword, mockServerDb, mockActionScope } = vi.hoisted(
  () => ({
    mockConfirmAdminPassword: vi.fn<(password: string) => Promise<boolean>>(),
    mockServerDb: vi.fn(),
    mockActionScope: vi.fn(),
  }),
);

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionOrigin.ts', () => import('./fakes/actionOrigin.ts'));
vi.mock('../lib/auth/actionScope.ts', async () => {
  const fake = await import('./fakes/actionScope.ts');
  mockActionScope.mockImplementation(fake.actionScope);
  return { actionScope: mockActionScope };
});
vi.mock('../lib/auth/pageScope.ts', () => import('./fakes/pageScope.ts'));
vi.mock('../lib/auth/recheckScope.ts', () => import('./fakes/recheckScope.ts'));
vi.mock(
  '../lib/auth/liveAuthority.ts',
  () => import('./fakes/liveAuthority.ts'),
);
vi.mock('../lib/auth/stepUpGate.ts', async () => ({
  stepUpGate: (await import('./fakes/stepUpGate.ts')).fakeStepUpGate(
    mockConfirmAdminPassword,
  ),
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

const { projects, routes, sources, workspaceSettings } = schema;
const KEY = randomBytes(32).toString('base64');
const FEED_A = 'https://a.example/feed.xml';
const FEED_B = 'https://b.example/feed.xml';
const FEED_C = 'https://c.example/feed.xml';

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

  it('refuses project changes for a sample project but saves workspace settings from it', async () => {
    const sampleId = await newProject(false);
    await db
      .update(projects)
      .set({ sample: true })
      .where(eq(projects.id, sampleId));
    expect(
      await save(
        {
          sources: choices({ listen: { ...choices().listen, hn: true } }),
        },
        sampleId,
      ),
    ).toBe('failed');
    expect(await rows(sampleId)).toEqual([]);

    expect(
      await save(
        { set: { GITHUB_TOKEN: 'gh-token' }, password: 'right', sources: null },
        sampleId,
      ),
    ).toBe('ok');
    const settings = await readSettings(db, KEY, DEFAULT_WORKSPACE_ID);
    expect(settings.status === 'ok' && settings.secrets).toMatchObject({
      GITHUB_TOKEN: 'gh-token',
    });
    expect(await rows(sampleId)).toEqual([]);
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

  it('refuses an X interval below the admin floor, with or without a key change', async () => {
    expect(
      await save({ set: { X_BEARER_TOKEN: 'x-token' }, password: 'right' }),
    ).toBe('ok');
    const [before] = await db.select().from(schema.adminSettings);
    if (before === undefined) throw new Error('settings were not imported');
    await db.update(schema.adminSettings).set({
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
      await db.update(schema.adminSettings).set({ value: before.value });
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
    const [before] = await db.select().from(schema.adminSettings);
    if (before === undefined) throw new Error('settings were not imported');
    await db.update(schema.adminSettings).set({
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
      await db.update(schema.adminSettings).set({ value: before.value });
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

  it('use the session, without asking for a password', async () => {
    expect(await save({ sources: addC })).toBe('ok');
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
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

  it('use the session when there is no encryption key', async () => {
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect(await save({ sources: addC })).toBe('ok');
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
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
    const release = await holdSettingsLock(testDb.url, DEFAULT_WORKSPACE_ID);
    const clearing = save({ clear: ['X_BEARER_TOKEN'], password: 'right' });
    await untilWaitingOnLock(db);
    const starting = startListeningAction(draftId, true);
    await untilWaitingOnLock(db, 2);
    await release();
    expect(await clearing).toBe('ok');
    expect(await starting).toBe('x-unavailable');
    expect(await rows(draftId)).toEqual([
      expect.objectContaining({ type: 'x', enabled: false }),
    ]);
  });
});

describe('brief destinations', () => {
  const custom = {
    useDefault: false,
    schedule: { time: '09:30', timezone: 'UTC', quietDay: 'skip' as const },
  };

  async function destination(
    output: Parameters<typeof addRoute>[2]['output'],
    id = projectId,
  ) {
    return db.transaction((tx) =>
      addRoute(tx, KEY, {
        projectId: id,
        name: null,
        match: {},
        output,
        briefs: true,
      }),
    );
  }

  const webhook = {
    kind: 'webhook' as const,
    url: 'https://hook.invented.example/in',
    secret: 'w'.repeat(32),
  };

  async function briefs() {
    const list = await db
      .select({ id: routes.id, briefs: routes.briefs })
      .from(routes)
      .orderBy(asc(routes.id));
    return Object.fromEntries(list.map((row) => [row.id, row.briefs]));
  }

  async function briefTime() {
    const [row] = await db
      .select({ time: projects.briefTime })
      .from(projects)
      .where(eq(projects.id, projectId));
    return row?.time ?? null;
  }

  it('sets exactly the selected destinations with the session, and never touches Linear or a null selection', async () => {
    const first = await destination(webhook);
    const second = await destination({
      kind: 'slack',
      webhookUrl: 'https://hooks.slack.com/services/invented',
    });
    const linear = await destination({
      kind: 'linear',
      apiKey: 'lin_api_invented',
      teamId: 'team-1',
    });
    expect(
      await save({
        sources: null,
        password: 'stale-form-text',
        briefRoutes: { selected: [second], shown: [first, second] },
      }),
    ).toBe('ok');
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
    expect(await briefs()).toEqual({
      [first]: false,
      [second]: true,
      [linear]: true,
    });
    expect(await save({ sources: null, briefRoutes: null })).toBe('ok');
    expect(await briefs()).toMatchObject({ [first]: false, [second]: true });
    expect(
      await save({
        sources: null,
        briefRoutes: { selected: [], shown: [first, second] },
      }),
    ).toBe('ok');
    expect(await briefs()).toMatchObject({ [first]: false, [second]: false });
  });

  it('asks for manage-routes only when the selection is sent', async () => {
    const first = await destination(webhook);
    mockActionScope.mockClear();
    await save({ sources: null, brief: custom });
    expect(mockActionScope.mock.calls[0]?.[0]).not.toContain('manage-routes');
    mockActionScope.mockClear();
    await save({
      sources: null,
      briefRoutes: { selected: [first], shown: [first] },
    });
    expect(mockActionScope.mock.calls[0]?.[0]).toContain('manage-routes');
  });

  it.each([
    { label: 'a destination added after the form loaded', kind: 'added' },
    { label: 'another project’s destination', kind: 'foreign' },
    { label: 'a Linear destination', kind: 'linear' },
    { label: 'a deleted destination', kind: 'deleted' },
  ] as const)(
    'refuses $label as a conflict and writes nothing',
    async ({ kind }) => {
      const first = await destination(webhook);
      const other = await destination(webhook, await newProject(false));
      const linear = await destination({
        kind: 'linear',
        apiKey: 'lin_api_invented',
        teamId: 'team-1',
      });
      const gone = await destination(webhook);
      await db.delete(routes).where(eq(routes.id, gone));
      const shown = {
        added: [first],
        foreign: [first, other],
        linear: [first, linear],
        deleted: [first, gone],
      }[kind];
      if (kind === 'added') await destination(webhook);
      const before = await briefs();
      expect(
        await save({
          sources: null,
          brief: custom,
          briefRoutes: { selected: [], shown },
        }),
      ).toBe('conflict');
      expect(await briefs()).toEqual(before);
      expect(await briefTime()).toBeNull();
    },
  );

  it('rejects a duplicate or unshown selection before any database work', async () => {
    const first = await destination(webhook);
    expect(
      await save({
        sources: null,
        briefRoutes: { selected: [first, first], shown: [first] },
      }),
    ).toBe('invalid');
    expect(
      await save({
        sources: null,
        briefRoutes: { selected: [first], shown: [] },
      }),
    ).toBe('invalid');
    expect(await briefs()).toEqual({ [first]: true });
  });

  it('rolls back the schedule and selection when the sources part of the same save is refused', async () => {
    const first = await destination(webhook);
    expect(
      await save({
        sources: choices({ listen: { ...choices().listen, github: true } }),
        brief: custom,
        briefRoutes: { selected: [], shown: [first] },
      }),
    ).toBe('credentials');
    expect(await briefs()).toEqual({ [first]: true });
    expect(await briefTime()).toBeNull();
    expect(await rows()).toEqual([]);
  });
});
