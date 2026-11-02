import { and, eq, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';

import {
  RESERVATION_PRUNE_BATCH,
  RESERVATION_RETENTION_MONTHS,
} from '../constants.ts';
import { budgetReservations } from '../db/schema.ts';
import type { Db } from '../types.ts';
import { budgetMonth } from './budgetMonth.ts';

export async function pruneReservations(db: Db, now: Date): Promise<void> {
  const cutoff = new Date(now);
  cutoff.setUTCDate(1);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RESERVATION_RETENTION_MONTHS);
  await db.delete(budgetReservations).where(
    inArray(
      budgetReservations.id,
      db
        .select({ id: budgetReservations.id })
        .from(budgetReservations)
        .where(
          and(
            lte(budgetReservations.month, budgetMonth(cutoff)),
            isNotNull(budgetReservations.closedAt),
            or(
              eq(budgetReservations.state, 'released'),
              and(
                eq(budgetReservations.state, 'settled'),
                sql`${budgetReservations.basis} in ('reported', 'conservative')`,
              ),
            ),
          ),
        )
        .limit(RESERVATION_PRUNE_BATCH)
        .for('update', { skipLocked: true }),
    ),
  );
}
