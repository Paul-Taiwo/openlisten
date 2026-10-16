import {
  DEFAULT_WORKSPACE_ID,
  budgetMonth,
  createDb,
  runMigrations,
  schema,
} from '@openlisten/core';
import { createTestDatabase, testConfig } from '@openlisten/core/testing';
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

import { budgetData } from '../lib/budget/budgetData.ts';
import { editCapAction } from '../lib/budget/editCapAction.ts';
import { ownerContext } from './fakes/ownerContext.ts';

const {
  mockConfirmAdminPassword,
  mockProjectChoice,
  mockActionScope,
  mockReady,
  mockServerDb,
} = vi.hoisted(() => ({
  mockConfirmAdminPassword: vi.fn(),
  mockProjectChoice: vi.fn(),
  mockActionScope: vi.fn(),
  mockReady: vi.fn<() => ReturnType<typeof testConfig>>(),
  mockServerDb: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionScope.ts', () => ({ actionScope: mockActionScope }));
vi.mock('../lib/auth/recheckScope.ts', () => import('./fakes/recheckScope.ts'));
vi.mock('../lib/auth/stepUpGate.ts', async () => ({
  stepUpGate: (await import('./fakes/stepUpGate.ts')).fakeStepUpGate(
    mockConfirmAdminPassword,
  ),
}));
vi.mock('../lib/projects/projectChoice.ts', () => ({
  projectChoice: mockProjectChoice,
}));
vi.mock('../lib/server/readyConfig.ts', () => ({
  readyConfig: () => Promise.resolve(mockReady()),
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));

const { budgets, projects, sources } = schema;
const NOW = new Date('2026-10-14T12:00:00Z');
const READY = testConfig({
  X_MONTHLY_CAP_USD: '10',
  LLM_MONTHLY_BUDGET_USD: '5',
  BUDGET_WARNING_PERCENT: '80',
  LLM_PROVIDER: 'openai',
  X_SURGE_POLL_INTERVAL_MINUTES: '5',
});

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;

async function xRow() {
  const [row] = await db
    .select()
    .from(budgets)
    .where(eq(budgets.projectId, projectId));
  return row;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'payments',
    })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('project insert returned no row');
  projectId = project.id;
  mockProjectChoice.mockResolvedValue({
    all: [{ id: projectId, name: 'Zuripay', packs: [] }],
    current: { id: projectId, name: 'Zuripay', packs: [] },
  });
  await db.insert(sources).values([
    { projectId, type: 'x', enabled: true, pollIntervalMinutes: 30 },
    { projectId, type: 'x', enabled: false, pollIntervalMinutes: 1 },
  ]);
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  mockActionScope.mockResolvedValue(ownerContext);
  mockReady.mockReturnValue(READY);
  await db.delete(budgets);
  await db.update(sources).set({ surgeUntil: null });
  await db.update(projects).set({ xCapUsd: null, llmBudgetUsd: null });
  mockConfirmAdminPassword.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('budgetData', () => {
  it('shows nothing recorded before the first paid request', async () => {
    const data = await budgetData(READY, projectId, NOW);
    expect(data.recorded).toBe(false);
    expect(data.cards.map((card) => card.capUsd)).toEqual([10, 5]);
  });

  it('shows a stored cap the instance limit holds lower, and only then', async () => {
    await db
      .update(projects)
      .set({ xCapUsd: 50 })
      .where(eq(projects.id, projectId));
    const limited = {
      ...READY,
      limits: { ...READY.limits, X_MONTHLY_CAP_MAX_USD: 20 },
    };
    expect((await budgetData(limited, projectId, NOW)).cards[0]).toMatchObject({
      capUsd: 20,
      requestedUsd: 50,
    });
    expect((await budgetData(READY, projectId, NOW)).cards[0]).toMatchObject({
      capUsd: 50,
      requestedUsd: null,
    });
  });

  it('reports spend, the current workspace cap and per-query spend from getSpend', async () => {
    await db.insert(budgets).values({
      projectId,
      provider: 'x',
      month: budgetMonth(NOW),
      capUsd: 20,
      spentUsd: 8.5,
      perQuery: { 'small query': 1.5, 'big query': 7 },
    });
    const data = await budgetData(READY, projectId, NOW);
    expect(data.recorded).toBe(true);
    expect(data.cards[0]).toMatchObject({
      provider: 'x',
      spentUsd: 8.5,
      capUsd: 10,
      warning: true,
      exhausted: false,
    });
    expect(data.queries.map((row) => row.query)).toEqual([
      'big query',
      'small query',
    ]);
  });

  it('uses only enabled X sources for the poll interval, and surge when it is on', async () => {
    expect((await budgetData(READY, projectId, NOW)).pollIntervalMinutes).toBe(
      30,
    );
    await db
      .update(sources)
      .set({ surgeUntil: new Date(NOW.getTime() + 3_600_000) })
      .where(eq(sources.enabled, true));
    expect((await budgetData(READY, projectId, NOW)).pollIntervalMinutes).toBe(
      5,
    );
  });

  it('marks the LLM card as local when Ollama is the provider', async () => {
    const local = testConfig({ LLM_PROVIDER: 'ollama' });
    const data = await budgetData(local, projectId, NOW);
    expect(data.cards.map((card) => card.local)).toEqual([false, true]);
  });
});

describe('editCapAction', () => {
  async function caps() {
    const [row] = await db
      .select({ x: projects.xCapUsd, llm: projects.llmBudgetUsd })
      .from(projects)
      .where(eq(projects.id, projectId));
    return row;
  }

  it('keeps a held saved cap on an unchanged save, so a higher maximum restores it', async () => {
    const held = {
      ...READY,
      limits: { ...READY.limits, X_MONTHLY_CAP_MAX_USD: 20 },
    };
    await db
      .update(projects)
      .set({ xCapUsd: 50 })
      .where(eq(projects.id, projectId));
    mockReady.mockReturnValue(held);
    expect(await editCapAction(projectId, 'x', 50, null)).toBe('ok');
    expect(await caps()).toEqual({ x: 50, llm: null });
    expect((await budgetData(held, projectId, NOW)).cards[0]?.capUsd).toBe(20);
    expect((await budgetData(READY, projectId, NOW)).cards[0]?.capUsd).toBe(50);
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
  });

  it('asks no password to follow a higher default the maximum holds at the current cap', async () => {
    const higher = testConfig({ X_MONTHLY_CAP_USD: '25' });
    const held = {
      ...higher,
      limits: { ...higher.limits, X_MONTHLY_CAP_MAX_USD: 20 },
    };
    mockReady.mockReturnValue(held);
    await db
      .update(projects)
      .set({ xCapUsd: 20 })
      .where(eq(projects.id, projectId));
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(await editCapAction(projectId, 'x', null, null)).toBe('ok');
    expect(await caps()).toEqual({ x: null, llm: null });
    expect((await budgetData(held, projectId, NOW)).cards[0]?.capUsd).toBe(20);
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
  });

  it('lowers the project cap without a password and leaves spend alone', async () => {
    await db.insert(budgets).values({
      projectId,
      provider: 'x',
      month: budgetMonth(NOW),
      capUsd: 10,
      spentUsd: 3.25,
    });
    expect(await editCapAction(projectId, 'x', 4, null)).toBe('ok');
    expect(await caps()).toEqual({ x: 4, llm: null });
    expect(await xRow()).toMatchObject({ spentUsd: 3.25 });
    expect((await budgetData(READY, projectId, NOW)).cards[0]?.capUsd).toBe(4);
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
  });

  it('raises a cap above the workspace default only with the admin password', async () => {
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(await editCapAction(projectId, 'x', 25, null)).toBe('password');
    expect(await editCapAction(projectId, 'x', 25, 'wrong')).toBe('password');
    expect((await caps())?.x).toBeNull();
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(await editCapAction(projectId, 'llm', 25, 'right')).toBe('ok');
    expect(await caps()).toEqual({ x: null, llm: 25 });
  });

  it('treats going back up after lowering as a raise', async () => {
    expect(await editCapAction(projectId, 'x', 4, null)).toBe('ok');
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(await editCapAction(projectId, 'x', 6, 'wrong')).toBe('password');
    expect((await caps())?.x).toBe(4);
  });

  it('goes back to the workspace default, asking for the password only when that raises the cap', async () => {
    expect(await editCapAction(projectId, 'x', 12, null)).toBe('password');
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(await editCapAction(projectId, 'x', 12, 'right')).toBe('ok');
    mockConfirmAdminPassword.mockReset();
    expect(await editCapAction(projectId, 'x', null, null)).toBe('ok');
    expect((await caps())?.x).toBeNull();
    expect(await editCapAction(projectId, 'x', 4, null)).toBe('ok');
    mockConfirmAdminPassword.mockResolvedValue(false);
    expect(await editCapAction(projectId, 'x', null, 'wrong')).toBe('password');
    expect((await caps())?.x).toBe(4);
  });

  it('pins a cap typed equal to the workspace default', async () => {
    expect(await editCapAction(projectId, 'x', 10, null)).toBe('ok');
    expect((await caps())?.x).toBe(10);
    expect((await budgetData(READY, projectId, NOW)).cards[0]?.custom).toBe(
      true,
    );
  });

  it('refuses a cap above the operator maximum and writes nothing', async () => {
    mockReady.mockReturnValue({
      ...READY,
      limits: { ...READY.limits, X_MONTHLY_CAP_MAX_USD: 20 },
    });
    mockConfirmAdminPassword.mockResolvedValue(true);
    expect(await editCapAction(projectId, 'x', 25, 'right')).toBe('limit');
    expect(await caps()).toEqual({ x: null, llm: null });
    expect(mockConfirmAdminPassword).not.toHaveBeenCalled();
  });

  it('refuses a negative or oversized amount', async () => {
    expect(await editCapAction(projectId, 'x', -1, null)).toBe('invalid');
    expect(await editCapAction(projectId, 'x', 1_000_000, 'x')).toBe('invalid');
    expect((await caps())?.x).toBeNull();
  });

  it('writes nothing when the request is not authorized', async () => {
    mockActionScope.mockResolvedValue(null);
    expect(await editCapAction(projectId, 'x', 1, null)).toBe('invalid');
    expect((await caps())?.x).toBeNull();
  });

  it('refuses an unknown project or provider', async () => {
    expect(
      await editCapAction('00000000-0000-4000-8000-000000000000', 'x', 1, null),
    ).toBe('invalid');
    expect(await editCapAction(projectId, 'reddit', 1, null)).toBe('invalid');
    expect((await caps())?.x).toBeNull();
  });
});
