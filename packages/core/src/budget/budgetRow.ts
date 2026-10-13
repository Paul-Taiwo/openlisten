import { and, eq } from 'drizzle-orm';

import { budgets } from '../db/schema.ts';
import type { BudgetProvider, Db } from '../types.ts';

export async function budgetRow(
  db: Db,
  projectId: string,
  provider: BudgetProvider,
  month: string,
) {
  const [row] = await db
    .select()
    .from(budgets)
    .where(
      and(
        eq(budgets.projectId, projectId),
        eq(budgets.provider, provider),
        eq(budgets.month, month),
      ),
    );
  return row;
}
