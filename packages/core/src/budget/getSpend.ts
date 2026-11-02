import { and, eq, sql } from 'drizzle-orm';

import { MICROS_PER_USD } from '../constants.ts';
import { budgetReservations } from '../db/schema.ts';
import { budgetMonth } from './budgetMonth.ts';
import { budgetRow } from './budgetRow.ts';
import { monthProjection } from './monthProjection.ts';
import { projectCap } from './projectCap.ts';
import type { BudgetProvider, Db, Spend, CapRule } from '../types.ts';

export async function getSpend(
  db: Db,
  projectId: string,
  provider: BudgetProvider,
  now: Date,
  rule: CapRule,
): Promise<Spend> {
  const month = budgetMonth(now);
  const [row, capUsd, [held]] = await Promise.all([
    budgetRow(db, projectId, provider, month),
    projectCap(db, projectId, provider, rule),
    db
      .select({
        estimated: sql<string>`coalesce(sum(${budgetReservations.countedMicros}) filter (where ${budgetReservations.basis} in ('conservative', 'recovered')), 0)`,
        reserved: sql<string>`coalesce(sum(${budgetReservations.worstMicros}) filter (where ${budgetReservations.state} = 'open'), 0)`,
      })
      .from(budgetReservations)
      .where(
        and(
          eq(budgetReservations.projectId, projectId),
          eq(budgetReservations.provider, provider),
          eq(budgetReservations.month, month),
        ),
      ),
  ]);
  const estimatedUsd = Number(held?.estimated ?? 0) / MICROS_PER_USD;
  const reservedUsd = Number(held?.reserved ?? 0) / MICROS_PER_USD;
  if (row === undefined)
    return {
      capUsd,
      spentUsd: 0,
      perQuery: {},
      projectedUsd: 0,
      recorded: false,
      estimatedUsd,
      reservedUsd,
    };
  return {
    capUsd,
    spentUsd: row.spentUsd,
    perQuery: row.perQuery,
    projectedUsd: monthProjection(row.spentUsd, now),
    recorded: true,
    estimatedUsd,
    reservedUsd,
  };
}
