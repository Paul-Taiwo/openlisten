import { eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';

import { budgetMonth } from './budgetMonth.ts';
import { COUNTER_TTL_SECONDS, RAISE_SCRIPT } from '../constants.ts';
import { counterKey } from './counterKey.ts';
import { budgets } from '../db/schema.ts';
import { microsUp } from './microsUp.ts';
import type { Db } from '../types.ts';

export async function rebuildBudgetCounters(
  db: Db,
  redis: Redis,
  now: Date = new Date(),
): Promise<number> {
  const month = budgetMonth(now);
  const rows = await db.select().from(budgets).where(eq(budgets.month, month));
  await Promise.all(
    rows.map((row) =>
      redis.eval(
        RAISE_SCRIPT,
        1,
        counterKey(row.projectId, row.provider, month),
        microsUp(row.spentUsd),
        COUNTER_TTL_SECONDS,
      ),
    ),
  );
  return rows.length;
}
