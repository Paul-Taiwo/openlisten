import { budgetMonth } from './budgetMonth.ts';
import { budgetRow } from './budgetRow.ts';
import { effectiveCap } from './effectiveCap.ts';
import { monthProjection } from './monthProjection.ts';
import type { BudgetProvider, Db, Spend } from '../types.ts';

export async function getSpend(
  db: Db,
  projectId: string,
  provider: BudgetProvider,
  now: Date,
  envCapUsd: number,
): Promise<Spend | null> {
  const row = await budgetRow(db, projectId, provider, budgetMonth(now));
  if (!row) return null;
  return {
    capUsd: effectiveCap(envCapUsd, row.capOverrideUsd),
    spentUsd: row.spentUsd,
    perQuery: row.perQuery,
    projectedUsd: monthProjection(row.spentUsd, now),
  };
}
