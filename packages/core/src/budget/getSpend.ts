import { budgetMonth } from './budgetMonth.ts';
import { budgetRow } from './budgetRow.ts';
import type { BudgetProvider, Db, Spend } from '../types.ts';

export async function getSpend(
  db: Db,
  projectId: string,
  provider: BudgetProvider,
  now: Date = new Date(),
): Promise<Spend | null> {
  const row = await budgetRow(db, projectId, provider, budgetMonth(now));
  if (!row) return null;
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const elapsed = now.getTime() - start;
  return {
    capUsd: row.capUsd,
    spentUsd: row.spentUsd,
    perQuery: row.perQuery,
    projectedUsd:
      elapsed === 0 ? row.spentUsd : (row.spentUsd * (end - start)) / elapsed,
  };
}
