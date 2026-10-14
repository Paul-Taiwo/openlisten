import { budgetMonth, createDb, runMigrations, schema } from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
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

const {
  mockProjectChoice,
  mockRequireSession,
  mockServerConfig,
  mockServerDb,
} = vi.hoisted(() => ({
  mockProjectChoice: vi.fn(),
  mockRequireSession: vi.fn(),
  mockServerConfig: vi.fn(),
  mockServerDb: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/requireSession.ts', () => ({
  requireSession: mockRequireSession,
}));
vi.mock('../lib/projects/projectChoice.ts', () => ({
  projectChoice: mockProjectChoice,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: mockServerConfig,
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));

const { budgets, projects, sources } = schema;
const NOW = new Date('2026-10-14T12:00:00Z');
const CONFIG = {
  X_MONTHLY_CAP_USD: 10,
  LLM_MONTHLY_BUDGET_USD: 5,
  BUDGET_WARNING_PERCENT: 80,
  LLM_PROVIDER: 'openai',
  X_SURGE_POLL_INTERVAL_MINUTES: 5,
};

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
    .values({ name: 'Zuripay', description: 'payments' })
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
  mockRequireSession.mockResolvedValue(undefined);
  mockServerConfig.mockReturnValue(CONFIG);
  await db.delete(budgets);
  await db.update(sources).set({ surgeUntil: null });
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
    const data = await budgetData(projectId, NOW);
    expect(data.recorded).toBe(false);
    expect(data.cards.map((card) => card.capUsd)).toEqual([10, 5]);
  });

  it('reports spend, the current env cap and per-query spend from getSpend', async () => {
    await db.insert(budgets).values({
      projectId,
      provider: 'x',
      month: budgetMonth(NOW),
      capUsd: 20,
      spentUsd: 8.5,
      perQuery: { 'small query': 1.5, 'big query': 7 },
    });
    const data = await budgetData(projectId, NOW);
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
    expect((await budgetData(projectId, NOW)).pollIntervalMinutes).toBe(30);
    await db
      .update(sources)
      .set({ surgeUntil: new Date(NOW.getTime() + 3_600_000) })
      .where(eq(sources.enabled, true));
    expect((await budgetData(projectId, NOW)).pollIntervalMinutes).toBe(5);
  });

  it('marks the LLM card as local when Ollama is the provider', async () => {
    mockServerConfig.mockReturnValue({ ...CONFIG, LLM_PROVIDER: 'ollama' });
    const data = await budgetData(projectId, NOW);
    expect(data.cards.map((card) => card.local)).toEqual([false, true]);
  });
});

describe('editCapAction', () => {
  it('lowers this month’s cap without touching the env cap', async () => {
    expect(await editCapAction(projectId, 'x', 4)).toEqual({ ok: true });
    expect(await xRow()).toMatchObject({ capUsd: 10, capOverrideUsd: 4 });
    expect((await budgetData(projectId, NOW)).cards[0]?.capUsd).toBe(4);
  });

  it('changes only the override on a month that already has spend', async () => {
    await db.insert(budgets).values({
      projectId,
      provider: 'x',
      month: budgetMonth(NOW),
      capUsd: 10,
      spentUsd: 3.25,
    });
    expect(await editCapAction(projectId, 'x', 6)).toEqual({ ok: true });
    expect(await xRow()).toMatchObject({
      capUsd: 10,
      spentUsd: 3.25,
      capOverrideUsd: 6,
    });
  });

  it('accepts exactly the env cap and refuses anything above it or below zero', async () => {
    expect(await editCapAction(projectId, 'x', 10.01)).toEqual({ ok: false });
    expect(await editCapAction(projectId, 'x', -1)).toEqual({ ok: false });
    expect(await xRow()).toBeUndefined();
    expect(await editCapAction(projectId, 'x', 10)).toEqual({ ok: true });
  });

  it('writes nothing without a session', async () => {
    mockRequireSession.mockRejectedValue(new Error('NEXT_REDIRECT'));
    await expect(editCapAction(projectId, 'x', 1)).rejects.toThrow(
      'NEXT_REDIRECT',
    );
    expect(await xRow()).toBeUndefined();
  });

  it('refuses an unknown project or provider', async () => {
    expect(
      await editCapAction('00000000-0000-4000-8000-000000000000', 'x', 1),
    ).toEqual({ ok: false });
    expect(await editCapAction(projectId, 'reddit', 1)).toEqual({ ok: false });
    expect(await xRow()).toBeUndefined();
  });
});
