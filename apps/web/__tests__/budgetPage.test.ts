import { randomUUID } from 'node:crypto';

import { testConfig } from '@openlisten/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import BudgetPage from '../app/budget/page.tsx';

const {
  mockBudgetData,
  mockProjectChoice,
  mockReady,
  mockRecordedSpend,
  nothing,
} = vi.hoisted(() => ({
  mockBudgetData: vi.fn(),
  mockProjectChoice: vi.fn(),
  mockReady: vi.fn(),
  mockRecordedSpend: vi.fn(),
  nothing: () => null,
}));

vi.mock('server-only', () => ({}));
vi.mock('../components/AutoRefresh.tsx', () => ({ AutoRefresh: nothing }));
vi.mock('../components/budget/BudgetAlert.tsx', () => ({
  BudgetAlert: nothing,
}));
vi.mock('../components/budget/BudgetCardView.tsx', () => ({
  BudgetCardView: nothing,
}));
vi.mock('../components/budget/DraftSpend.tsx', () => ({
  DraftSpend: nothing,
}));
vi.mock('../components/budget/SettingsPausedNotice.tsx', () => ({
  SettingsPausedNotice: nothing,
}));
vi.mock('../components/EmptyState.tsx', () => ({ EmptyState: nothing }));
vi.mock('../components/PageHeading.tsx', () => ({ PageHeading: nothing }));
vi.mock('../components/shell/AppShell.tsx', () => ({ AppShell: nothing }));
vi.mock('../lib/auth/actionScope.ts', () => import('./fakes/actionScope.ts'));
vi.mock('../lib/auth/pageScope.ts', () => import('./fakes/pageScope.ts'));
vi.mock('../lib/auth/recheckScope.ts', () => import('./fakes/recheckScope.ts'));
vi.mock(
  '../lib/auth/liveAuthority.ts',
  () => import('./fakes/liveAuthority.ts'),
);
vi.mock('../lib/projects/projectChoice.ts', () => ({
  projectChoice: mockProjectChoice,
}));
vi.mock('../lib/budget/queries/getBudget.ts', () => ({
  getBudget: mockBudgetData,
}));
vi.mock('../lib/shell/shellData.ts', () => ({
  shellData: () => Promise.resolve({}),
}));
vi.mock('../lib/setup/firstDraftId.ts', () => ({
  firstDraftId: () => Promise.resolve(null),
}));
vi.mock('../lib/server/settingsDb.ts', () => ({
  settingsDb: () => Promise.resolve({}),
}));
vi.mock('../lib/server/readyConfig.ts', () => ({ readyConfig: mockReady }));
vi.mock('../lib/budget/recordedSpend.ts', () => ({
  recordedSpend: mockRecordedSpend,
}));
vi.mock('../components/budget/RecordedSpendView.tsx', () => ({
  RecordedSpendView: nothing,
}));
vi.mock('@openlisten/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openlisten/core')>()),
  classifySettings: () => Promise.resolve({ status: 'ok' }),
}));

const cookieProject = { id: randomUUID(), name: 'Zuripay', packs: [] };
const otherProject = { id: randomUUID(), name: 'Ledgerly', packs: [] };

function page(query: Record<string, string | string[]>) {
  return BudgetPage({ searchParams: Promise.resolve(query) });
}

beforeEach(() => {
  mockBudgetData.mockReset();
  mockRecordedSpend.mockReset();
  mockRecordedSpend.mockResolvedValue({ providers: [], queries: [] });
  mockReady.mockResolvedValue(testConfig());
  mockBudgetData.mockResolvedValue({ cards: [], queries: [], recorded: false });
  mockProjectChoice.mockResolvedValue({
    all: [cookieProject, otherProject],
    current: cookieProject,
  });
});

describe('BudgetPage', () => {
  it('shows recorded spend without caps when settings cannot be used', async () => {
    mockReady.mockResolvedValue(null);
    await page({});
    expect(mockRecordedSpend).toHaveBeenCalledWith(
      cookieProject.id,
      expect.any(Date),
    );
    expect(mockBudgetData).not.toHaveBeenCalled();
  });

  it('shows the project named in the address, not the switcher’s', async () => {
    await page({ project: otherProject.id });
    expect(mockBudgetData).toHaveBeenCalledWith(
      expect.anything(),
      otherProject.id,
      expect.any(Date),
    );
    expect(mockBudgetData).not.toHaveBeenCalledWith(
      expect.anything(),
      cookieProject.id,
      expect.any(Date),
    );
  });

  it('follows the switcher when the address names no project', async () => {
    await page({});
    expect(mockBudgetData).toHaveBeenCalledWith(
      expect.anything(),
      cookieProject.id,
      expect.any(Date),
    );
  });

  it.each([
    ['a malformed id', 'nope'],
    ['an unknown id', randomUUID()],
  ])('is not found for %s', async (label, project) => {
    await expect(page({ project }), label).rejects.toThrow();
    expect(mockBudgetData).not.toHaveBeenCalled();
  });

  it('is not found for a repeated project parameter', async () => {
    await expect(
      page({ project: [otherProject.id, otherProject.id] }),
    ).rejects.toThrow();
    expect(mockBudgetData).not.toHaveBeenCalled();
  });
});
