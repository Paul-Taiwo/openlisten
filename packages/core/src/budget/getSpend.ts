import { budgetMonth } from './budgetMonth.ts';
import { budgetRow } from './budgetRow.ts';
import { monthProjection } from './monthProjection.ts';
import { projectCap } from './projectCap.ts';
import type { BudgetProvider, Db, Spend } from '../types.ts';

export async function getSpend(
  db: Db,
  projectId: string,
  provider: BudgetProvider,
  now: Date,
  defaultCapUsd: number,
): Promise<Spend> {
  const [row, capUsd] = await Promise.all([
    budgetRow(db, projectId, provider, budgetMonth(now)),
    projectCap(db, projectId, provider, defaultCapUsd),
  ]);
  if (row === undefined)
    return {
      capUsd,
      spentUsd: 0,
      perQuery: {},
      projectedUsd: 0,
      recorded: false,
    };
  return {
    capUsd,
    spentUsd: row.spentUsd,
    perQuery: row.perQuery,
    projectedUsd: monthProjection(row.spentUsd, now),
    recorded: true,
  };
}
