import { randomBytes } from 'node:crypto';

import {
  BudgetExceededError,
  DEFAULT_WORKSPACE_ID,
  SECONDS_PER_HOUR,
  createDb,
  createLogger,
  createRedis,
  loadBootstrapConfig,
  loadPacks,
  OutboundRefusedError,
  runMigrations,
  schema,
  settingsRevision,
  writeSettings,
  type SettingsKey,
  type SettingsValues,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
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

import {
  PREVIEW_MEMORY_KEY,
  PREVIEWS_KEY,
  PREVIEWS_MAX,
} from '../lib/constants.ts';
import { capValue } from '../lib/cost/capValue.ts';
import { getCost } from '../lib/cost/queries/getCost.ts';
import { previewXAction } from '../lib/cost/actions/previewXAction.ts';
import { readyPreview } from '../lib/cost/readyPreview.ts';
import { readyConfig } from '../lib/server/readyConfig.ts';
import { saveCostAction } from '../lib/cost/actions/saveCostAction.ts';
import { saveKeywordsAction } from '../lib/setup/saveKeywordsAction.ts';
import { saveProductAction } from '../lib/setup/saveProductAction.ts';
import { startListeningAction } from '../lib/setup/startListeningAction.ts';
import type { CostForm } from '../lib/types.ts';
import { ownerContext } from './fakes/ownerContext.ts';
import { holdAdminSettings, untilWaitingOnLock } from './fakes/settingsLock.ts';

const {
  mockConfirmAdminPassword,
  mockCreateXAdapter,
  mockPreview,
  mockServerDb,
  mockServerRedis,
} = vi.hoisted(() => ({
  mockConfirmAdminPassword: vi.fn(),
  mockCreateXAdapter: vi.fn(),
  mockPreview: vi.fn(),
  mockServerDb: vi.fn(),
  mockServerRedis: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionOrigin.ts', () => import('./fakes/actionOrigin.ts'));
vi.mock('../lib/auth/actionScope.ts', () => import('./fakes/actionScope.ts'));
vi.mock('../lib/auth/pageScope.ts', () => import('./fakes/pageScope.ts'));
vi.mock('../lib/auth/recheckScope.ts', () => import('./fakes/recheckScope.ts'));
const { logLines } = vi.hoisted(() => ({ logLines: [] as string[] }));
const { mockLiveAuthority } = vi.hoisted(() => ({
  mockLiveAuthority: vi.fn(() => Promise.resolve(true)),
}));
vi.mock('../lib/auth/liveAuthority.ts', () => ({
  liveAuthority: () => mockLiveAuthority,
}));
vi.mock('../lib/auth/stepUpGate.ts', async () => ({
  stepUpGate: (await import('./fakes/stepUpGate.ts')).fakeStepUpGate(
    mockConfirmAdminPassword,
  ),
}));
vi.mock('../lib/projects/selectProject.ts', () => ({
  selectProject: () => Promise.resolve(),
}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: () => loadBootstrapConfig(process.env),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverRedis.ts', () => ({
  serverRedis: mockServerRedis,
}));
vi.mock('../lib/server/serverPacks.ts', () => ({
  serverPacks: () => loadPacks(['ng']),
}));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () =>
    createLogger({
      name: 'test',
      destination: { write: (line: string) => logLines.push(line) },
    }),
}));
const { mockWorkspaceFetch } = vi.hoisted(() => ({
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
}));
vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation(actual.workspaceFetch);
  return { ...actual, workspaceFetch: mockWorkspaceFetch };
});
vi.mock('@openlisten/sources', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/sources')>()),
  createXAdapter: mockCreateXAdapter,
}));

const { budgetReservations, budgets, projects, sources } = schema;
const PREVIEW = {
  sampledPosts: 4,
  sampleCostUsd: 0.02,
  estimatedMonthlyCostUsd: 6.8,
  lowerBound: false,
  sampledAt: new Date().toISOString(),
};
const MEMORY_SECONDS = 24 * SECONDS_PER_HOUR;
const KEY = randomBytes(32).toString('base64');
const BASELINE: SettingsValues = {
  X_BEARER_TOKEN: 'x-token',
  X_MONTHLY_CAP_USD: '10',
  LLM_MONTHLY_BUDGET_USD: '5',
};
const CHANGED: SettingsKey[] = [
  'X_PRICE_PER_POST_READ',
  'X_POLL_INTERVAL_MINUTES',
  'X_QUERY_LANGUAGES',
];

const memoryKey = () => `${PREVIEW_MEMORY_KEY}:${draftId}`;

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let redis: ReturnType<typeof createRedis>;
let draftId: string;

function form(overrides: Partial<CostForm> = {}): CostForm {
  return {
    xCapUsd: null,
    llmBudgetUsd: null,
    pollIntervalMinutes: 30,
    password: null,
    ...overrides,
  };
}

async function store(set: SettingsValues, clear: SettingsKey[] = []) {
  const outcome = await writeSettings(
    db,
    process.env,
    DEFAULT_WORKSPACE_ID,
    {
      set,
      clear,
      revision: await settingsRevision(db, DEFAULT_WORKSPACE_ID),
    },
    new Date(),
    { authorize: () => Promise.resolve(true) },
  );
  if (outcome !== 'ok') throw new Error(outcome);
}

async function ready() {
  const config = await readyConfig(ownerContext);
  if (config === null) throw new Error('settings are not ready');
  return config;
}

async function caps() {
  const [row] = await db
    .select({ x: projects.xCapUsd, llm: projects.llmBudgetUsd })
    .from(projects)
    .where(eq(projects.id, draftId));
  return row;
}

async function xSource() {
  const [row] = await db
    .select()
    .from(sources)
    .where(eq(sources.projectId, draftId));
  return row;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db, { ...testEnv(), ENCRYPTION_KEY: KEY });
  redis = createRedis(loadBootstrapConfig().REDIS_URL);
  mockServerDb.mockReturnValue(db);
  mockServerRedis.mockReturnValue(redis);
  mockCreateXAdapter.mockReturnValue({ preview: mockPreview });
});

beforeEach(async () => {
  vi.stubEnv('ENCRYPTION_KEY', KEY);
  await store(BASELINE, CHANGED);
  await db.delete(projects);
  mockConfirmAdminPassword.mockReset();
  mockPreview.mockReset();
  const saved = await saveProductAction(null, DEFAULT_WORKSPACE_ID, {
    name: 'Zuripay',
    website: 'https://zuripay.example',
    description: 'Payments',
    xHandle: '',
  });
  if (saved.status !== 'ok') throw new Error('draft was not created');
  draftId = saved.projectId;
  await saveKeywordsAction(draftId, [
    { term: 'Zuripay', group: 'brand', position: 0, kept: true },
  ]);
  await db.insert(sources).values({
    projectId: draftId,
    type: 'x',
    enabled: false,
    pollIntervalMinutes: 30,
  });
  await redis.del(`${PREVIEWS_KEY}:${draftId}`);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await redis.del(memoryKey(), `${PREVIEWS_KEY}:${draftId}`);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

describe('capValue', () => {
  it('keeps an untouched default on .env, pins any deliberate edit and refuses a blank', () => {
    expect(capValue('10', false, false, 10)).toBeNull();
    expect(capValue('10', false, true, 10)).toBe(10);
    expect(capValue('10', true, false, 10)).toBe(10);
    expect(capValue('4', true, false, 10)).toBe(4);
    expect(capValue(' ', true, false, 10)).toBeNaN();
  });
});

describe('saveCostAction', () => {
  it.each([
    ['refuses', 40, 'limit'],
    ['keeps', 5, 'ok'],
  ] as const)(
    '%s a new interval when the floor changes while the save waits on the admin settings lock',
    async (label, floor, outcome) => {
      const [before] = await db.select().from(schema.adminSettings);
      if (before === undefined) throw new Error('settings were not imported');
      const release = await holdAdminSettings(testDb.url, (tx) =>
        tx.update(schema.adminSettings).set({
          value: JSON.stringify({
            values: {},
            limits: { POLL_INTERVAL_FLOOR_MINUTES: floor },
          }),
        }),
      );
      try {
        const pending = saveCostAction(
          draftId,
          form({ xCapUsd: 4, pollIntervalMinutes: 35 }),
        );
        await untilWaitingOnLock(db);
        await release();
        expect(await pending, label).toBe(outcome);
        expect(await caps()).toEqual(
          outcome === 'ok' ? { x: 4, llm: null } : { x: null, llm: null },
        );
        expect((await xSource())?.pollIntervalMinutes).toBe(
          outcome === 'ok' ? 35 : 30,
        );
      } finally {
        await db.update(schema.adminSettings).set({ value: before.value });
      }
    },
  );

  it('lowers a cap and changes the X interval without a password', async () => {
    expect(
      await saveCostAction(
        draftId,
        form({ xCapUsd: 4, pollIntervalMinutes: 60 }),
      ),
    ).toBe('ok');
    expect(await caps()).toEqual({ x: 4, llm: null });
    expect((await xSource())?.pollIntervalMinutes).toBe(60);
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
  });

  it('writes nothing when a mixed raise and lower lacks the password', async () => {
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(
      await saveCostAction(
        draftId,
        form({
          xCapUsd: 4,
          llmBudgetUsd: 20,
          pollIntervalMinutes: 5,
          password: 'wrong',
        }),
      ),
    ).toBe('password');
    expect(await caps()).toEqual({ x: null, llm: null });
    expect((await xSource())?.pollIntervalMinutes).toBe(30);
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(
      await saveCostAction(
        draftId,
        form({ xCapUsd: 4, llmBudgetUsd: 20, password: 'right' }),
      ),
    ).toBe('ok');
    expect(await caps()).toEqual({ x: 4, llm: 20 });
  });

  it('refuses a blank amount and a finished setup', async () => {
    expect(await saveCostAction(draftId, form({ xCapUsd: Number.NaN }))).toBe(
      'invalid',
    );
    await db
      .update(projects)
      .set({ draft: false })
      .where(eq(projects.id, draftId));
    expect(await saveCostAction(draftId, form({ xCapUsd: 4 }))).toBe(
      'finished',
    );
  });

  it('accepts a saved interval outside the menu', async () => {
    expect(
      await saveCostAction(draftId, form({ pollIntervalMinutes: 45 })),
    ).toBe('ok');
  });

  it('refuses a new interval below the admin floor before any write, but keeps an unchanged one', async () => {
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
        await saveCostAction(
          draftId,
          form({ xCapUsd: 4, pollIntervalMinutes: 35 }),
        ),
      ).toBe('limit');
      expect(await caps()).toEqual({ x: null, llm: null });
      expect((await xSource())?.pollIntervalMinutes).toBe(30);
      expect(
        await saveCostAction(
          draftId,
          form({ xCapUsd: 4, pollIntervalMinutes: 30 }),
        ),
      ).toBe('ok');
      expect(await caps()).toEqual({ x: 4, llm: null });
      expect((await xSource())?.pollIntervalMinutes).toBe(30);
    } finally {
      await db.update(schema.adminSettings).set({ value: before.value });
    }
  });

  it('pins an explicit interval equal to the default, keeps it when the default changes, and resets on null', async () => {
    await db
      .update(sources)
      .set({ pollIntervalMinutes: null })
      .where(eq(sources.projectId, draftId));
    expect(
      await saveCostAction(draftId, form({ pollIntervalMinutes: 30 })),
    ).toBe('ok');
    expect((await xSource())?.pollIntervalMinutes).toBe(30);
    await store({ X_POLL_INTERVAL_MINUTES: '60' });
    expect((await getCost(await ready(), draftId)).pollIntervalMinutes).toBe(
      30,
    );
    expect(
      await saveCostAction(draftId, form({ pollIntervalMinutes: null })),
    ).toBe('ok');
    expect((await xSource())?.pollIntervalMinutes).toBeNull();
    expect((await getCost(await ready(), draftId)).pollIntervalMinutes).toBe(
      60,
    );
  });

  it('keeps an inherited interval on an untouched save and a pin on a caps-only save', async () => {
    await db
      .update(sources)
      .set({ pollIntervalMinutes: null })
      .where(eq(sources.projectId, draftId));
    const inherited = (await getCost(await ready(), draftId))
      .pollIntervalOverride;
    expect(
      await saveCostAction(
        draftId,
        form({ xCapUsd: 4, pollIntervalMinutes: inherited }),
      ),
    ).toBe('ok');
    expect((await xSource())?.pollIntervalMinutes).toBeNull();
    await db
      .update(sources)
      .set({ pollIntervalMinutes: 45 })
      .where(eq(sources.projectId, draftId));
    const pinned = (await getCost(await ready(), draftId)).pollIntervalOverride;
    expect(
      await saveCostAction(
        draftId,
        form({ xCapUsd: 3, pollIntervalMinutes: pinned }),
      ),
    ).toBe('ok');
    expect((await xSource())?.pollIntervalMinutes).toBe(45);
  });
});

describe('previewXAction', () => {
  it('admits no paid preview when authority ends while the preview waits on its cache', async () => {
    const { createXAdapter } = await vi.importActual<
      typeof import('@openlisten/sources')
    >('@openlisten/sources');
    mockCreateXAdapter.mockImplementationOnce(createXAdapter);
    let authorityOn = true;
    mockLiveAuthority.mockImplementation(() => Promise.resolve(authorityOn));
    let release = (): void => {
      throw new Error('cache read not held');
    };
    let held = release;
    const released = new Promise<void>((resolve) => {
      release = () => {
        resolve();
      };
    });
    const holding = new Promise<void>((resolve) => {
      held = () => {
        resolve();
      };
    });
    let first = true;
    mockServerRedis.mockReturnValue(
      Object.assign(Object.create(redis) as typeof redis, {
        get: async (key: string) => {
          if (first) {
            first = false;
            held();
            await released;
          }
          return redis.get(key);
        },
      }),
    );
    const fetch = vi.fn<typeof globalThis.fetch>();
    mockWorkspaceFetch.mockReturnValueOnce(fetch);
    const spend = async () => ({
      budgets: await db
        .select()
        .from(budgets)
        .where(eq(budgets.projectId, draftId)),
      reservations: await db
        .select()
        .from(budgetReservations)
        .where(eq(budgetReservations.projectId, draftId)),
    });
    const before = await spend();
    let outcome: Promise<unknown> = Promise.resolve();
    try {
      outcome = previewXAction(draftId, true, null);
      await holding;
      authorityOn = false;
    } finally {
      release();
    }
    expect(await outcome).toEqual({ status: 'invalid' });
    expect(fetch).not.toHaveBeenCalled();
    expect(await spend()).toEqual(before);
    mockServerRedis.mockReturnValue(redis);
    mockLiveAuthority.mockImplementation(() => Promise.resolve(true));
  });

  it('logs a failed preview whose budget close also fails without the search text', async () => {
    const { createXAdapter } = await vi.importActual<
      typeof import('@openlisten/sources')
    >('@openlisten/sources');
    mockCreateXAdapter.mockImplementationOnce(createXAdapter);
    let transactions = 0;
    mockServerDb.mockReturnValue(
      Object.assign(Object.create(db) as typeof db, {
        transaction: (...args: Parameters<typeof db.transaction>) => {
          transactions += 1;
          return transactions === 1
            ? db.transaction(...args)
            : Promise.reject(
                Object.assign(new Error('invented database secretdb'), {
                  code: 'ECONNREFUSED',
                }),
              );
        },
      }),
    );
    mockWorkspaceFetch.mockReturnValueOnce(
      vi.fn<typeof globalThis.fetch>(() =>
        Promise.reject(
          Object.assign(new TypeError('invented provider secretprov'), {
            code: 'ECONNRESET',
          }),
        ),
      ),
    );
    logLines.length = 0;
    try {
      await previewXAction(draftId, true, {
        kind: 'keywords',
        choices: [
          {
            term: 'Zqxsentinelquery',
            group: 'brand',
            position: null,
            kept: true,
          },
        ],
      });
    } finally {
      mockServerDb.mockReturnValue(db);
    }
    const paired = logLines.find((line) =>
      line.includes('closing its budget reservation also failed'),
    );
    expect(JSON.parse(paired ?? '{}')).toMatchObject({
      projectId: draftId,
      provider: 'x',
      operation: 'x-recent-search',
      failure: { name: 'TypeError', code: 'ECONNRESET' },
      accounting: { name: 'Error', code: 'ECONNREFUSED' },
    });
    for (const secret of ['Zqxsentinelquery', 'secretdb', 'secretprov'])
      expect(paired).not.toContain(secret);
  });

  it('runs only with consent and returns the estimate fields', async () => {
    mockPreview.mockResolvedValue(PREVIEW);
    mockWorkspaceFetch.mockClear();
    expect(await previewXAction(draftId, false, null)).toEqual({
      status: 'invalid',
    });
    expect(mockPreview).not.toHaveBeenCalled();
    expect(await previewXAction(draftId, true, null)).toEqual({
      status: 'ok',
      estimatedMonthlyCostUsd: 6.8,
      sampledPosts: 4,
      lowerBound: false,
      capUsd: 10,
    });
    expect(mockPreview).toHaveBeenCalledWith(
      expect.objectContaining({ keywords: ['Zuripay'], cursor: null }),
    );
    const built = mockWorkspaceFetch.mock.calls.findIndex(
      ([, workspaceId, purpose]) =>
        workspaceId === DEFAULT_WORKSPACE_ID && purpose === 'credentialed',
    );
    expect(built).toBeGreaterThanOrEqual(0);
    const fetch: unknown = mockWorkspaceFetch.mock.results[built]?.value;
    expect(mockCreateXAdapter).toHaveBeenLastCalledWith(
      expect.objectContaining({ fetch }),
    );
  });

  it.each([
    [
      'an address refusal',
      new TypeError('fetch failed', {
        cause: new OutboundRefusedError('address', 'invented refusal'),
      }),
      'refused-address',
    ],
    [
      'a lookup failure',
      new TypeError('fetch failed', {
        cause: new OutboundRefusedError('unresolved', 'invented lookup'),
      }),
      'refused-unresolved',
    ],
    [
      'an unavailable policy',
      new TypeError('fetch failed', {
        cause: new OutboundRefusedError('policy', 'invented policy'),
      }),
      'refused-policy',
    ],
    ['a provider failure', new Error('invented provider failure'), 'failed'],
  ])('keeps %s apart from budget refusals', async (name, error, status) => {
    mockPreview.mockRejectedValue(error);
    expect(await previewXAction(draftId, true, null)).toEqual({ status });
  });

  it('refuses without an X source or token', async () => {
    await db.delete(sources);
    expect(await previewXAction(draftId, true, null)).toEqual({
      status: 'no-x',
    });
    await db.insert(sources).values({
      projectId: draftId,
      type: 'x',
      enabled: false,
      pollIntervalMinutes: 30,
    });
    await store({}, ['X_BEARER_TOKEN']);
    expect(await previewXAction(draftId, true, null)).toEqual({
      status: 'no-x',
    });
    expect(mockPreview).not.toHaveBeenCalled();
  });

  it('previews an unsaved keyword change on a live project without saving it', async () => {
    await db
      .update(projects)
      .set({ draft: false })
      .where(eq(projects.id, draftId));
    mockPreview.mockResolvedValue(PREVIEW);
    const change = {
      kind: 'keywords' as const,
      choices: [
        {
          term: 'Zuri pay',
          group: 'brand' as const,
          position: null,
          kept: true,
        },
      ],
    };
    expect(await previewXAction(draftId, true, change)).toMatchObject({
      status: 'ok',
    });
    expect(mockPreview).toHaveBeenCalledWith(
      expect.objectContaining({ keywords: ['Zuri pay'] }),
    );
    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, draftId));
    expect(project?.keywords).toEqual(['Zuripay']);
  });

  it('reports a budget refusal and stops after the hourly limit', async () => {
    mockPreview.mockRejectedValue(new BudgetExceededError('x', 10));
    expect(await previewXAction(draftId, true, null)).toEqual({
      status: 'budget',
    });
    mockPreview.mockResolvedValue(PREVIEW);
    for (let index = 1; index < PREVIEWS_MAX; index += 1)
      await previewXAction(draftId, true, null);
    expect(await previewXAction(draftId, true, null)).toEqual({
      status: 'busy',
    });
  });
});

describe('startListeningAction', () => {
  it('starts X only with the consent', async () => {
    expect(await startListeningAction(draftId, false)).toBe('ok');
    expect((await xSource())?.enabled).toBe(false);
  });

  it('starts X when the consent is given', async () => {
    expect(await startListeningAction(draftId, true)).toBe('ok');
    expect((await xSource())?.enabled).toBe(true);
  });
});

describe('the preview Ready remembers', () => {
  const later = (seconds: number) =>
    new Date(Date.parse(PREVIEW.sampledAt) + seconds * 1000);

  it('shows the last explicit preview of the saved draft without running one', async () => {
    mockPreview.mockResolvedValue(PREVIEW);
    expect(await readyPreview(await ready(), draftId, later(1))).toEqual({
      status: 'none',
    });
    await previewXAction(draftId, true, null);
    mockPreview.mockClear();
    await redis.del(`${PREVIEWS_KEY}:${draftId}`);
    expect(await readyPreview(await ready(), draftId, later(60))).toEqual({
      status: 'fresh',
      sampledAt: PREVIEW.sampledAt,
      estimatedMonthlyCostUsd: 6.8,
      lowerBound: false,
    });
    expect(mockPreview).not.toHaveBeenCalled();
    expect(await redis.get(`${PREVIEWS_KEY}:${draftId}`)).toBeNull();
    const ttl = await redis.ttl(memoryKey());
    expect(ttl).toBeGreaterThan(MEMORY_SECONDS - 60);
    expect(ttl).toBeLessThanOrEqual(MEMORY_SECONDS);
  });

  it('reports an old sample as expired, keeping no amount, by its sample time', async () => {
    mockPreview.mockResolvedValue(PREVIEW);
    await previewXAction(draftId, true, null);
    expect(await readyPreview(await ready(), draftId, later(901))).toEqual({
      status: 'expired',
      sampledAt: PREVIEW.sampledAt,
    });
  });

  it('keeps a cached sample’s age and skips one older than the memory window', async () => {
    const old = new Date(Date.now() - (MEMORY_SECONDS + 60) * 1000);
    mockPreview.mockResolvedValue({ ...PREVIEW, sampledAt: old.toISOString() });
    expect((await previewXAction(draftId, true, null)).status).toBe('ok');
    expect(await redis.get(memoryKey())).toBeNull();
  });

  it.each([
    [
      'keywords',
      async () => {
        await db
          .update(projects)
          .set({ keywords: ['Zuripay', 'ZuriPee'] })
          .where(eq(projects.id, draftId));
      },
    ],
    [
      'negative keywords',
      async () => {
        await db
          .update(projects)
          .set({ negativeKeywords: ['jobs'] })
          .where(eq(projects.id, draftId));
      },
    ],
    [
      'the poll interval',
      async () => {
        await db
          .update(sources)
          .set({ pollIntervalMinutes: 60 })
          .where(eq(sources.projectId, draftId));
      },
    ],
    ['the X token', () => store({ X_BEARER_TOKEN: 'other-token' })],
    [
      'the region packs',
      async () => {
        await db
          .update(projects)
          .set({ packs: ['ng'] })
          .where(eq(projects.id, draftId));
      },
    ],
    ['the X price', () => store({ X_PRICE_PER_POST_READ: '0.01' })],
  ])(
    'says the preview is out of date after a change to %s',
    async (label, change) => {
      await store({ X_QUERY_LANGUAGES: 'en' });
      mockPreview.mockResolvedValue(PREVIEW);
      await previewXAction(draftId, true, null);
      await change();
      expect(
        await readyPreview(await ready(), draftId, later(60)),
        label,
      ).toEqual({
        status: 'changed',
        sampledAt: PREVIEW.sampledAt,
      });
    },
  );

  it('ignores a cap change, which does not change the sample', async () => {
    mockPreview.mockResolvedValue(PREVIEW);
    await previewXAction(draftId, true, null);
    await db
      .update(projects)
      .set({ xCapUsd: 3 })
      .where(eq(projects.id, draftId));
    expect((await readyPreview(await ready(), draftId, later(60))).status).toBe(
      'fresh',
    );
  });

  it('samples with the saved interval, not the workspace default', async () => {
    await store({ X_POLL_INTERVAL_MINUTES: '60' });
    mockPreview.mockResolvedValue(PREVIEW);
    await previewXAction(draftId, true, null);
    expect(mockPreview.mock.lastCall?.[0]).toMatchObject({
      config: { pollIntervalMinutes: 30 },
    });
    expect((await readyPreview(await ready(), draftId, later(60))).status).toBe(
      'fresh',
    );
  });

  it('remembers nothing from a failed, unsaved or live preview', async () => {
    mockPreview.mockRejectedValue(new Error('X failed'));
    await previewXAction(draftId, true, null);
    expect(await redis.get(memoryKey())).toBeNull();
    mockPreview.mockResolvedValue(PREVIEW);
    await previewXAction(draftId, true, {
      kind: 'keywords',
      choices: [
        { term: 'ZuriPee', group: 'brand', position: null, kept: true },
      ],
    });
    expect(await redis.get(memoryKey())).toBeNull();
    await db
      .update(projects)
      .set({ draft: false })
      .where(eq(projects.id, draftId));
    await previewXAction(draftId, true, null);
    expect(await redis.get(memoryKey())).toBeNull();
  });

  it('still returns a paid preview when remembering it fails', async () => {
    mockPreview.mockResolvedValue(PREVIEW);
    vi.spyOn(redis, 'set').mockRejectedValueOnce(new Error('redis down'));
    expect((await previewXAction(draftId, true, null)).status).toBe('ok');
    expect(mockPreview).toHaveBeenCalledTimes(1);
    expect(await redis.get(memoryKey())).toBeNull();
  });

  it('shows no preview when the record cannot be read, without running one', async () => {
    mockPreview.mockResolvedValue(PREVIEW);
    await previewXAction(draftId, true, null);
    mockPreview.mockClear();
    await redis.del(`${PREVIEWS_KEY}:${draftId}`);
    vi.spyOn(redis, 'get').mockRejectedValueOnce(new Error('redis down'));
    expect(await readyPreview(await ready(), draftId, later(60))).toEqual({
      status: 'none',
    });
    expect(mockPreview).not.toHaveBeenCalled();
    expect(await redis.get(`${PREVIEWS_KEY}:${draftId}`)).toBeNull();
  });

  it('treats a malformed record as no preview', async () => {
    await redis.set(memoryKey(), '{"fingerprint":1}', 'EX', 60);
    expect(await readyPreview(await ready(), draftId, later(1))).toEqual({
      status: 'none',
    });
    await redis.set(memoryKey(), 'not json', 'EX', 60);
    expect(await readyPreview(await ready(), draftId, later(1))).toEqual({
      status: 'none',
    });
  });
});
