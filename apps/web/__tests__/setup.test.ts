import { randomBytes } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  createRedis,
  lockSettings,
  runMigrations,
  schema,
  writeSettings,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testConfig,
  testEnv,
} from '@openlisten/core/testing';
import type * as Llm from '@openlisten/llm';
import type { LlmOutcome, LlmProvider, LlmRequest } from '@openlisten/llm';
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

import { KEYWORD_CHOICES_MAX } from '../lib/constants.ts';
import { projectChoice } from '../lib/projects/projectChoice.ts';
import { generateSuggestionsAction } from '../lib/setup/generateSuggestionsAction.ts';
import { keywordChoices } from '../lib/setup/keywordChoices.ts';
import { saveKeywordsAction } from '../lib/setup/saveKeywordsAction.ts';
import { saveProductAction } from '../lib/setup/saveProductAction.ts';
import { saveRegionAction } from '../lib/setup/saveRegionAction.ts';
import { startListeningAction } from '../lib/setup/startListeningAction.ts';
import { countingServer } from './fakes/countingServer.ts';

const {
  mockResolveLlm,
  mockSettingsStatus,
  mockSelectProject,
  mockServerConfig,
  mockServerDb,
  mockServerRedis,
} = vi.hoisted(() => ({
  mockResolveLlm: vi.fn(),
  mockSelectProject: vi.fn(),
  mockServerConfig: vi.fn<() => unknown>(),
  mockSettingsStatus: vi.fn<() => string>(),
  mockServerDb: vi.fn(),
  mockServerRedis: vi.fn(),
}));

vi.mock('server-only', () => ({}));
const { mockWorkspaceFetch } = vi.hoisted(() => ({
  mockWorkspaceFetch: vi.fn<typeof import('@openlisten/core').workspaceFetch>(),
}));
vi.mock('@openlisten/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openlisten/core')>();
  mockWorkspaceFetch.mockImplementation(actual.workspaceFetch);
  return { ...actual, workspaceFetch: mockWorkspaceFetch };
});
vi.mock('@openlisten/llm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/llm')>()),
  resolveLlm: mockResolveLlm,
}));
vi.mock('../lib/auth/actionOrigin.ts', () => import('./fakes/actionOrigin.ts'));
vi.mock('../lib/auth/actionScope.ts', () => import('./fakes/actionScope.ts'));
vi.mock('../lib/auth/pageScope.ts', () => import('./fakes/pageScope.ts'));
vi.mock('../lib/auth/recheckScope.ts', () => import('./fakes/recheckScope.ts'));
const { mockLiveAuthority } = vi.hoisted(() => ({
  mockLiveAuthority: vi.fn(() => Promise.resolve(true)),
}));
vi.mock('../lib/auth/liveAuthority.ts', () => ({
  liveAuthority: () => mockLiveAuthority,
}));
vi.mock('../lib/projects/selectProject.ts', () => ({
  selectProject: mockSelectProject,
}));
vi.mock('../lib/projects/selectedProjectId.ts', () => ({
  selectedProjectId: () => Promise.resolve(null),
}));
vi.mock('../lib/server/runtimeConfig.ts', () => ({
  runtimeConfig: () =>
    Promise.resolve({
      status: mockSettingsStatus(),
      config: mockServerConfig(),
      limits: testConfig().limits,
      revision: 0,
    }),
}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: mockServerConfig,
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverRedis.ts', () => ({
  serverRedis: mockServerRedis,
}));
vi.mock('../lib/server/serverPacks.ts', () => ({
  serverPacks: () =>
    Promise.resolve([{ id: 'ng', name: 'Nigeria', description: 'Local' }]),
}));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}));

const { budgets, keywordSuggestions, projects } = schema;
const { config } = testConfig();
const redis = createRedis(config.REDIS_URL);
const PRODUCT = {
  name: 'Zuripay',
  website: 'https://zuripay.example',
  description: 'Payments for Nigerian businesses',
  xHandle: '@zuripay_demo',
};
const usage = { inputTokens: 100, outputTokens: 50 };

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;

function provider(answer: unknown, calls: LlmRequest<unknown>[]) {
  const fake: LlmProvider = {
    model: 'fake',
    billedCallsPerRequest: 1,
    complete: ((request: LlmRequest<unknown>): Promise<LlmOutcome<unknown>> => {
      calls.push(request);
      return Promise.resolve({
        status: 'ok',
        value: request.schema.parse(answer),
        usage,
      });
    }) as LlmProvider['complete'],
  };
  return {
    status: 'ready',
    setup: { provider: fake, priceInputPerMtok: 1, priceOutputPerMtok: 1 },
  };
}

async function newDraft(): Promise<string> {
  const saved = await saveProductAction(null, DEFAULT_WORKSPACE_ID, PRODUCT);
  if (saved.status !== 'ok') throw new Error('draft was not created');
  return saved.projectId;
}

async function project(id: string) {
  const [row] = await db.select().from(projects).where(eq(projects.id, id));
  return row;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db);
  mockServerDb.mockReturnValue(db);
  mockServerRedis.mockReturnValue(redis);
});

beforeEach(async () => {
  vi.unstubAllEnvs();
  await db.delete(schema.workspaceSettings);
  await db.delete(projects).where(eq(projects.draft, true));
  mockServerConfig.mockReturnValue({
    ...config,
    LLM_MONTHLY_BUDGET_USD: 5,
    X_BEARER_TOKEN: undefined,
  });
  mockResolveLlm.mockReset();
  mockSettingsStatus.mockReturnValue('ok');
  mockSelectProject.mockReset();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await redis.quit();
  await db.$client.end();
  await testDb.drop();
});

describe('saveProductAction', () => {
  it('creates a draft with the handle stored without @', async () => {
    const id = await newDraft();
    expect(await project(id)).toMatchObject({
      draft: true,
      xHandle: 'zuripay_demo',
      website: 'https://zuripay.example',
    });
  });

  it('keeps one draft: starting setup again reuses it', async () => {
    const first = await newDraft();
    const again = await saveProductAction(null, DEFAULT_WORKSPACE_ID, {
      ...PRODUCT,
      name: 'Again',
    });
    expect(again).toEqual({ status: 'ok', projectId: first });
    expect((await project(first))?.name).toBe('Again');
  });

  it('stores an empty handle as null and needs a website', async () => {
    const id = await newDraft();
    await saveProductAction(id, DEFAULT_WORKSPACE_ID, {
      ...PRODUCT,
      xHandle: '',
    });
    expect((await project(id))?.xHandle).toBeNull();
    expect(
      await saveProductAction(id, DEFAULT_WORKSPACE_ID, {
        ...PRODUCT,
        website: '',
      }),
    ).toEqual({
      status: 'invalid',
    });
  });

  it('refuses a new handle when the keyword list is full, but not one already listed', async () => {
    const id = await newDraft();
    await saveKeywordsAction(id, [
      { term: '@zuripay_demo', group: 'handle', position: null, kept: true },
      ...[...Array(KEYWORD_CHOICES_MAX - 1).keys()].map((index) => ({
        term: `term ${String(index)}`,
        group: 'brand' as const,
        position: index,
        kept: false,
      })),
    ]);
    expect(
      await saveProductAction(id, DEFAULT_WORKSPACE_ID, {
        ...PRODUCT,
        xHandle: '@zuripay_new',
      }),
    ).toEqual({ status: 'full' });
    expect((await project(id))?.xHandle).toBe('zuripay_demo');
    expect(await keywordChoices(id)).toHaveLength(KEYWORD_CHOICES_MAX);
    expect(
      await saveProductAction(id, DEFAULT_WORKSPACE_ID, {
        ...PRODUCT,
        name: 'Renamed',
      }),
    ).toEqual({ status: 'ok', projectId: id });
  });

  it('offers the product handle as a Handles keyword', async () => {
    const id = await newDraft();
    expect(await keywordChoices(id)).toEqual([
      { term: '@zuripay_demo', group: 'handle', position: null, kept: true },
    ]);
  });

  it('refuses a malformed handle or a non-web address', async () => {
    expect(
      await saveProductAction(null, DEFAULT_WORKSPACE_ID, {
        ...PRODUCT,
        xHandle: '@not a handle',
      }),
    ).toEqual({ status: 'invalid' });
    expect(
      await saveProductAction(null, DEFAULT_WORKSPACE_ID, {
        ...PRODUCT,
        website: 'javascript:alert(1)',
      }),
    ).toEqual({ status: 'invalid' });
  });

  it('never edits a live project', async () => {
    const id = await newDraft();
    await db.update(projects).set({ draft: false }).where(eq(projects.id, id));
    expect(
      await saveProductAction(id, DEFAULT_WORKSPACE_ID, {
        ...PRODUCT,
        name: 'Renamed',
      }),
    ).toEqual({ status: 'invalid' });
    expect((await project(id))?.name).toBe('Zuripay');
  });
});

describe('saveKeywordsAction', () => {
  it('splits kept terms by group and records every choice', async () => {
    const id = await newDraft();
    expect(
      await saveKeywordsAction(id, [
        { term: 'Zuripay', group: 'brand', position: 0, kept: true },
        { term: '@zuri_founder', group: 'founder', position: 1, kept: true },
        { term: 'jobs', group: 'negative', position: 2, kept: true },
        { term: 'Zuri pay', group: 'misspelling', position: 3, kept: false },
      ]),
    ).toEqual({ ok: true });
    expect(await project(id)).toMatchObject({
      keywords: ['Zuripay'],
      negativeKeywords: ['jobs'],
      founderHandles: ['zuri_founder'],
    });
    const stored = await db
      .select()
      .from(keywordSuggestions)
      .where(eq(keywordSuggestions.projectId, id));
    expect(
      stored.map(({ term, status, position }) => ({ term, status, position })),
    ).toEqual(
      expect.arrayContaining([
        { term: 'Zuri pay', status: 'dismissed', position: 3 },
        { term: '@zuri_founder', status: 'accepted', position: 1 },
      ]),
    );
  });

  it('keeps the last spelling of a term repeated in another case', async () => {
    const id = await newDraft();
    await saveKeywordsAction(id, [
      { term: 'Zuripay', group: 'brand', position: 0, kept: false },
      { term: 'zuripay', group: 'brand', position: null, kept: true },
    ]);
    expect((await project(id))?.keywords).toEqual(['zuripay']);
  });

  it('refuses an @ term that is not a valid handle in any group', async () => {
    const id = await newDraft();
    expect(
      await saveKeywordsAction(id, [
        { term: '@acme hq', group: 'brand', position: null, kept: true },
      ]),
    ).toEqual({ ok: false });
  });

  it('refuses a founder term that is not a handle, and quoted terms', async () => {
    const id = await newDraft();
    expect(
      await saveKeywordsAction(id, [
        { term: 'Ada Founder', group: 'founder', position: null, kept: true },
      ]),
    ).toEqual({ ok: false });
    expect(
      await saveKeywordsAction(id, [
        { term: 'say "hi"', group: 'brand', position: null, kept: true },
      ]),
    ).toEqual({ ok: false });
    expect((await project(id))?.founderHandles).toEqual([]);
  });
});

describe('generateSuggestionsAction', () => {
  it('admits no paid call when authority is gone by the time of the request', async () => {
    const id = await newDraft();
    const calls: LlmRequest<unknown>[] = [];
    mockResolveLlm.mockReturnValue(
      provider({ suggestions: [{ term: 'Zuripay', group: 'brand' }] }, calls),
    );
    mockLiveAuthority.mockResolvedValueOnce(false);
    expect(await generateSuggestionsAction(id)).toEqual({ status: 'failed' });
    expect(calls).toEqual([]);
    expect(
      await db.select().from(budgets).where(eq(budgets.projectId, id)),
    ).toEqual([]);
  });

  it('reports no AI when no provider is set up', async () => {
    mockResolveLlm.mockReturnValue({ status: 'disabled', reason: 'none' });
    mockWorkspaceFetch.mockClear();
    expect(await generateSuggestionsAction(await newDraft())).toEqual({
      status: 'no-ai',
    });
    const built = mockWorkspaceFetch.mock.calls.findIndex(
      ([, workspaceId, purpose]) =>
        workspaceId === DEFAULT_WORKSPACE_ID && purpose === 'credentialed',
    );
    expect(built).toBeGreaterThanOrEqual(0);
    expect(mockResolveLlm).toHaveBeenLastCalledWith(
      expect.anything(),
      mockWorkspaceFetch.mock.results[built]?.value,
    );
  });

  it('stores suggestions in reply order, drops non-handles and charges the budget', async () => {
    const id = await newDraft();
    const calls: LlmRequest<unknown>[] = [];
    mockResolveLlm.mockReturnValue(
      provider(
        {
          suggestions: [
            { term: 'Zuripay', group: 'brand' },
            { term: 'Ada the founder', group: 'founder' },
            { term: '@acme hq', group: 'brand' },
            { term: 'jobs', group: 'negative' },
            { term: 'Zuripay refund', group: 'complaint_phrase' },
          ],
        },
        calls,
      ),
    );
    const outcome = await generateSuggestionsAction(id);
    expect(calls).toHaveLength(1);
    expect(outcome).toEqual({
      status: 'ok',
      suggestions: [
        { term: 'Zuripay', group: 'brand', position: 0, kept: true },
        { term: 'jobs', group: 'negative', position: 3, kept: true },
        {
          term: 'Zuripay refund',
          group: 'complaint_phrase',
          position: 4,
          kept: false,
        },
        { term: '@zuripay_demo', group: 'handle', position: null, kept: true },
      ],
    });
    const [spend] = await db
      .select()
      .from(budgets)
      .where(eq(budgets.projectId, id));
    expect(spend?.spentUsd).toBeCloseTo(
      (usage.inputTokens + usage.outputTokens) / 1_000_000,
    );
  });

  it('keeps earlier choices and places when suggestions run again', async () => {
    const id = await newDraft();
    await saveKeywordsAction(id, [
      { term: 'Zuripay', group: 'brand', position: 0, kept: false },
    ]);
    mockResolveLlm.mockReturnValue(
      provider(
        {
          suggestions: [
            { term: 'Zuripay', group: 'brand' },
            { term: 'Zuri pay', group: 'misspelling' },
          ],
        },
        [],
      ),
    );
    expect(await generateSuggestionsAction(id)).toEqual({
      status: 'ok',
      suggestions: [
        { term: 'Zuripay', group: 'brand', position: 0, kept: false },
        { term: 'Zuri pay', group: 'misspelling', position: 2, kept: false },
      ],
    });
  });

  it('stores nothing when setup finished while the AI was answering', async () => {
    const id = await newDraft();
    mockResolveLlm.mockReturnValue({
      status: 'ready',
      setup: {
        provider: {
          model: 'fake',
          billedCallsPerRequest: 1,
          complete: async (request: LlmRequest<unknown>) => {
            await db
              .update(projects)
              .set({ draft: false })
              .where(eq(projects.id, id));
            return {
              status: 'ok',
              value: request.schema.parse({
                suggestions: [{ term: 'Zuripay', group: 'brand' }],
              }),
              usage,
            };
          },
        },
        priceInputPerMtok: 1,
        priceOutputPerMtok: 1,
      },
    });
    expect(await generateSuggestionsAction(id)).toEqual({ status: 'failed' });
    expect(
      (
        await db
          .select()
          .from(keywordSuggestions)
          .where(eq(keywordSuggestions.projectId, id))
      ).map((row) => row.term),
    ).toEqual(['@zuripay_demo']);
  });

  it('stops at the keyword limit and makes no call once the list is full', async () => {
    const id = await newDraft();
    const calls: LlmRequest<unknown>[] = [];
    await saveKeywordsAction(
      id,
      [...Array(KEYWORD_CHOICES_MAX - 2).keys()].map((index) => ({
        term: `term ${String(index)}`,
        group: 'brand' as const,
        position: index,
        kept: false,
      })),
    );
    mockResolveLlm.mockReturnValue(
      provider(
        {
          suggestions: [
            { term: 'one more', group: 'brand' },
            { term: 'two more', group: 'brand' },
            { term: 'three more', group: 'brand' },
          ],
        },
        calls,
      ),
    );
    const outcome = await generateSuggestionsAction(id);
    expect(outcome.status).toBe('ok');
    const terms = (await keywordChoices(id)).map((choice) => choice.term);
    expect(terms).toHaveLength(KEYWORD_CHOICES_MAX);
    expect(terms).not.toContain('three more');
    expect(await generateSuggestionsAction(id)).toEqual({ status: 'full' });
    expect(calls).toHaveLength(1);
  });

  it('makes no call once the LLM budget is used up', async () => {
    const id = await newDraft();
    const calls: LlmRequest<unknown>[] = [];
    mockServerConfig.mockReturnValue({ ...config, LLM_MONTHLY_BUDGET_USD: 0 });
    mockResolveLlm.mockReturnValue(provider({ suggestions: [] }, calls));
    expect(await generateSuggestionsAction(id)).toEqual({ status: 'budget' });
    expect(calls).toHaveLength(0);
  });

  it('reports a policy refusal for a local provider without connecting', async () => {
    const server = await countingServer();
    try {
      const { resolveLlm } =
        await vi.importActual<typeof Llm>('@openlisten/llm');
      mockResolveLlm.mockImplementation(resolveLlm);
      mockServerConfig.mockReturnValue({
        ...config,
        LLM_PROVIDER: 'ollama',
        LLM_MODEL: 'invented-model',
        OLLAMA_BASE_URL: `http://127.0.0.1:${String(server.port)}/v1`,
      });
      expect(await generateSuggestionsAction(await newDraft())).toEqual({
        status: 'refused-address',
      });
      expect(server.hits.count).toBe(0);
    } finally {
      await server.close();
    }
  });
});

describe('unreadable stored settings', () => {
  it('stops suggestions and Start listening instead of using env alone', async () => {
    const id = await newDraft();
    await saveKeywordsAction(id, [
      { term: 'Zuripay', group: 'brand', position: 0, kept: true },
    ]);
    const calls: LlmRequest<unknown>[] = [];
    mockResolveLlm.mockReturnValue(provider({ suggestions: [] }, calls));
    mockSettingsStatus.mockReturnValue('unreadable');
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    await db.insert(schema.workspaceSettings).values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      value: 'sealed with another key',
      revision: 1,
      updatedAt: new Date(),
    });
    expect(await generateSuggestionsAction(id)).toEqual({ status: 'failed' });
    expect(calls).toHaveLength(0);
    expect(await startListeningAction(id, false)).toBe('failed');
    expect((await project(id))?.draft).toBe(true);
  });
});

describe('saveRegionAction', () => {
  it('saves a known pack and refuses one that is not installed', async () => {
    const id = await newDraft();
    expect(await saveRegionAction(id, ['ng'])).toEqual({ ok: true });
    expect(await saveRegionAction(id, ['ke'])).toEqual({ ok: false });
    expect((await project(id))?.packs).toEqual(['ng']);
  });
});

describe('Free plan limits', () => {
  afterEach(async () => {
    await db
      .update(schema.workspaces)
      .set({ plan: 'unlimited' })
      .where(eq(schema.workspaces.id, DEFAULT_WORKSPACE_ID));
  });

  async function onFreePlan() {
    await db
      .delete(projects)
      .where(eq(projects.workspaceId, DEFAULT_WORKSPACE_ID));
    await db
      .update(schema.workspaces)
      .set({ plan: 'free' })
      .where(eq(schema.workspaces.id, DEFAULT_WORKSPACE_ID));
  }

  const terms = (count: number) =>
    Array.from({ length: count }, (unused, position) => ({
      term: `zuripay term ${String(position)}`,
      group: 'brand' as const,
      position,
      kept: true,
    }));

  it('refuses keywords over the Free plan limit, writing nothing', async () => {
    await onFreePlan();
    const id = await newDraft();
    expect(await saveKeywordsAction(id, terms(11))).toEqual({
      ok: false,
      problem: 'plan-keywords',
    });
    expect((await project(id))?.keywords).toEqual([]);
    expect(await saveKeywordsAction(id, terms(10))).toEqual({ ok: true });
  });

  async function whileSettingsLocked(during: () => Promise<void>) {
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holder = db.transaction(async (tx) => {
      await lockSettings(tx, DEFAULT_WORKSPACE_ID);
      locked();
      await released;
    });
    await ready;
    try {
      await during();
    } finally {
      release();
      await holder;
    }
  }

  async function untilWaiting() {
    for (let poll = 0; poll < 250; poll += 1) {
      const [row] = await db.execute<{ waiting: number }>(
        sql`select count(*)::int as waiting from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
      );
      if (row !== undefined && row.waiting > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('the save never waited on the settings lock');
  }

  it('applies a plan move that lands while a keyword save waits', async () => {
    await db
      .delete(projects)
      .where(eq(projects.workspaceId, DEFAULT_WORKSPACE_ID));
    const id = await newDraft();
    let saving: ReturnType<typeof saveKeywordsAction> | undefined;
    await whileSettingsLocked(async () => {
      saving = saveKeywordsAction(id, terms(11));
      await untilWaiting();
      await db
        .update(schema.workspaces)
        .set({ plan: 'free' })
        .where(eq(schema.workspaces.id, DEFAULT_WORKSPACE_ID));
    });
    expect(await saving).toEqual({ ok: false, problem: 'plan-keywords' });
    expect((await project(id))?.keywords).toEqual([]);
  });

  it('allows one listening project on the Free plan', async () => {
    await onFreePlan();
    const first = await newDraft();
    await saveKeywordsAction(first, terms(1));
    expect(await startListeningAction(first, false)).toBe('ok');
    const second = await newDraft();
    await saveKeywordsAction(second, terms(1));
    expect(await startListeningAction(second, false)).toBe('plan-projects');
    expect((await project(second))?.draft).toBe(true);
  });

  it('applies no project limit on the Unlimited plan', async () => {
    await db
      .delete(projects)
      .where(eq(projects.workspaceId, DEFAULT_WORKSPACE_ID));
    for (const index of [0, 1]) {
      const id = await newDraft();
      await saveKeywordsAction(id, terms(index + 1));
      expect(await startListeningAction(id, false)).toBe('ok');
    }
  });
});

describe('startListeningAction', () => {
  it('refuses a draft with no keywords', async () => {
    const id = await newDraft();
    await saveKeywordsAction(id, []);
    expect(await startListeningAction(id, false)).toBe('no-keywords');
    expect((await project(id))?.draft).toBe(true);
  });

  it('makes the project live, selects it and dismisses undecided suggestions', async () => {
    const id = await newDraft();
    await saveKeywordsAction(id, [
      { term: 'Zuripay', group: 'brand', position: 0, kept: true },
    ]);
    await db
      .insert(keywordSuggestions)
      .values({ projectId: id, term: 'Zuri pay', group: 'misspelling' });
    expect(await startListeningAction(id, false)).toBe('ok');
    expect((await project(id))?.draft).toBe(false);
    expect(mockSelectProject).toHaveBeenCalledWith(id);
    const [left] = await db
      .select()
      .from(keywordSuggestions)
      .where(eq(keywordSuggestions.term, 'Zuri pay'));
    expect(left?.status).toBe('dismissed');
  });

  it('checks the X query only when X is starting, and explains a missing token', async () => {
    const id = await newDraft();
    await db.insert(schema.sources).values({
      projectId: id,
      type: 'x',
      enabled: false,
      pollIntervalMinutes: 30,
    });
    await saveKeywordsAction(
      id,
      [...Array(10).keys()].map((index) => ({
        term: `${'long keyword phrase '.repeat(3)}${String(index)}`,
        group: 'brand' as const,
        position: index,
        kept: true,
      })),
    );
    const key = randomBytes(32).toString('base64');
    vi.stubEnv('ENCRYPTION_KEY', key);
    mockServerConfig.mockReturnValue({ ...config, ENCRYPTION_KEY: key });
    const allow = { authorize: () => Promise.resolve(true) };
    await writeSettings(
      db,
      { ...testEnv(), ENCRYPTION_KEY: key },
      DEFAULT_WORKSPACE_ID,
      { set: { X_BEARER_TOKEN: 'token' }, clear: [], revision: 0 },
      new Date(),
      allow,
    );
    expect(await startListeningAction(id, true)).toBe('x-query');
    expect((await project(id))?.draft).toBe(true);
    await writeSettings(
      db,
      { ...testEnv(), ENCRYPTION_KEY: key },
      DEFAULT_WORKSPACE_ID,
      { set: {}, clear: ['X_BEARER_TOKEN'], revision: 1 },
      new Date(),
      allow,
    );
    expect(await startListeningAction(id, true)).toBe('x-unavailable');
    expect((await project(id))?.draft).toBe(true);
    expect(await startListeningAction(id, false)).toBe('ok');
  });
});

describe('drafts outside setup', () => {
  it('are left out of the project list', async () => {
    const id = await newDraft();
    const { all } = await projectChoice(DEFAULT_WORKSPACE_ID);
    expect(all.map((item) => item.id)).not.toContain(id);
  });
});
