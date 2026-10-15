import {
  BudgetExceededError,
  createDb,
  createRedis,
  loadBootstrapConfig,
  runMigrations,
  schema,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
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

import { PREVIEWS_KEY, PREVIEWS_MAX } from '../lib/constants.ts';
import { capValue } from '../lib/cost/capValue.ts';
import { previewXAction } from '../lib/cost/previewXAction.ts';
import { saveCostAction } from '../lib/cost/saveCostAction.ts';
import { saveKeywordsAction } from '../lib/setup/saveKeywordsAction.ts';
import { saveProductAction } from '../lib/setup/saveProductAction.ts';
import { startListeningAction } from '../lib/setup/startListeningAction.ts';
import type { CostForm } from '../lib/types.ts';

const { mockConfirmAdminPassword, mockPreview, mockServerDb, mockServerRedis } =
  vi.hoisted(() => ({
    mockConfirmAdminPassword: vi.fn(),
    mockPreview: vi.fn(),
    mockServerDb: vi.fn(),
    mockServerRedis: vi.fn(),
  }));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/requireSession.ts', () => ({
  requireSession: () => Promise.resolve(),
}));
vi.mock('../lib/auth/confirmAdminPassword.ts', () => ({
  confirmAdminPassword: mockConfirmAdminPassword,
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
  serverPacks: () => Promise.resolve([]),
}));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}));
vi.mock('@openlisten/sources', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/sources')>()),
  createXAdapter: () => ({ preview: mockPreview }),
}));

const { projects, sources } = schema;
const PREVIEW = {
  sampledPosts: 4,
  sampleCostUsd: 0.02,
  estimatedMonthlyCostUsd: 6.8,
  lowerBound: false,
};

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
  redis = createRedis(loadBootstrapConfig().REDIS_URL);
  mockServerDb.mockReturnValue(db);
  mockServerRedis.mockReturnValue(redis);
});

beforeEach(async () => {
  vi.stubEnv('X_BEARER_TOKEN', 'x-token');
  vi.stubEnv('X_MONTHLY_CAP_USD', '10');
  vi.stubEnv('LLM_MONTHLY_BUDGET_USD', '5');
  await db.delete(projects);
  mockConfirmAdminPassword.mockReset();
  mockPreview.mockReset();
  const saved = await saveProductAction(null, {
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
});

describe('previewXAction', () => {
  it('runs only with consent and returns the estimate fields', async () => {
    mockPreview.mockResolvedValue(PREVIEW);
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
    vi.stubEnv('X_BEARER_TOKEN', '');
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
