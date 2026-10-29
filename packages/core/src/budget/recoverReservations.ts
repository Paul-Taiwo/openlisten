import { and, asc, eq, sql } from 'drizzle-orm';
import type { Logger } from 'pino';

import { MICROS_PER_USD, RESERVATION_RECOVERY_BATCH } from '../constants.ts';
import { budgetReservations, budgets } from '../db/schema.ts';
import type { Db, ReservationRecovery } from '../types.ts';

export async function recoverReservations(
  db: Db,
  logger: Logger,
): Promise<ReservationRecovery> {
  const candidates = await db
    .select({
      id: budgetReservations.id,
      projectId: budgetReservations.projectId,
      provider: budgetReservations.provider,
      month: budgetReservations.month,
    })
    .from(budgetReservations)
    .where(
      and(
        eq(budgetReservations.state, 'open'),
        sql`${budgetReservations.recoverAfter} < clock_timestamp()`,
      ),
    )
    .orderBy(asc(budgetReservations.recoverAfter), asc(budgetReservations.id))
    .limit(RESERVATION_RECOVERY_BATCH);
  const result: ReservationRecovery = {
    inspected: candidates.length,
    recovered: 0,
    skipped: 0,
  };
  for (const candidate of candidates) {
    const posted = await db.transaction(async (tx) => {
      const bucket = and(
        eq(budgets.projectId, candidate.projectId),
        eq(budgets.provider, candidate.provider),
        eq(budgets.month, candidate.month),
      );
      const [ledger] = await tx
        .select({ id: budgets.id })
        .from(budgets)
        .where(bucket)
        .for('update', { skipLocked: true });
      if (ledger === undefined) return null;
      const [row] = await tx
        .select()
        .from(budgetReservations)
        .where(
          and(
            eq(budgetReservations.id, candidate.id),
            eq(budgetReservations.state, 'open'),
            sql`${budgetReservations.recoverAfter} < clock_timestamp()`,
          ),
        )
        .for('update', { skipLocked: true });
      if (row === undefined) return null;
      await tx
        .update(budgetReservations)
        .set({
          state: 'settled',
          basis: 'recovered',
          countedMicros: row.worstMicros,
          closedAt: sql`clock_timestamp()`,
        })
        .where(eq(budgetReservations.id, row.id));
      const delta = sql`(${row.worstMicros}::numeric / ${MICROS_PER_USD})`;
      await tx
        .update(budgets)
        .set({
          spentUsd: sql`${budgets.spentUsd} + ${delta}`,
          perQuery: sql`jsonb_set(${budgets.perQuery}, ARRAY[${row.queryKey}]::text[], to_jsonb(coalesce((${budgets.perQuery} ->> ${row.queryKey})::numeric, 0) + ${delta}))`,
        })
        .where(bucket);
      return row;
    });
    if (posted === null) {
      result.skipped += 1;
      continue;
    }
    result.recovered += 1;
    logger.warn(
      {
        projectId: posted.projectId,
        provider: posted.provider,
        operation: posted.operation,
      },
      'Settled at worst case after an unconfirmed request',
    );
  }
  return result;
}
