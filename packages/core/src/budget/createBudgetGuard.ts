import { randomUUID } from 'node:crypto';

import { and, eq, sql } from 'drizzle-orm';

import { BudgetExceededError } from './budgetExceededError.ts';
import { budgetMonth } from './budgetMonth.ts';
import {
  MAX_BUDGET_MICROS,
  MICROS_PER_USD,
  RESERVATION_RECOVERY_MS,
} from '../constants.ts';
import { budgetReservations, budgets } from '../db/schema.ts';
import { microsUp } from './microsUp.ts';
import { projectCap } from './projectCap.ts';
import { safeErrorDiagnostic } from '../logger/safeErrorDiagnostic.ts';
import type {
  AdmissionCheck,
  BudgetGuard,
  BudgetGuardOptions,
  BudgetRequest,
  BudgetReservation,
  BudgetStatus,
  DbTransaction,
} from '../types.ts';

function boundedMicros(usd: number): number {
  const micros = microsUp(usd);
  if (micros > MAX_BUDGET_MICROS)
    throw new RangeError('Budget amount is outside the supported range');
  return micros;
}

export function createBudgetGuard(options: BudgetGuardOptions): BudgetGuard {
  const {
    db,
    projectId,
    provider,
    cap: rule,
    warningPercent,
    logger,
    now,
  } = options;

  const bucket = (month: string) =>
    and(
      eq(budgets.projectId, projectId),
      eq(budgets.provider, provider),
      eq(budgets.month, month),
    );

  async function lockBucket(tx: DbTransaction, month: string) {
    const [row] = await tx
      .select({ id: budgets.id })
      .from(budgets)
      .where(bucket(month))
      .for('update');
    if (row === undefined) throw new Error('Budget row is missing');
  }

  async function addSpend(
    tx: DbTransaction,
    month: string,
    queryKey: string,
    deltaMicros: number,
  ) {
    const delta = sql`(${deltaMicros}::numeric / ${MICROS_PER_USD})`;
    await tx
      .update(budgets)
      .set({
        spentUsd: sql`${budgets.spentUsd} + ${delta}`,
        perQuery: sql`jsonb_set(${budgets.perQuery}, ARRAY[${queryKey}]::text[], to_jsonb(coalesce((${budgets.perQuery} ->> ${queryKey})::numeric, 0) + ${delta}))`,
      })
      .where(bucket(month));
  }

  async function status(month: string, overrunMicros: number) {
    const [row] = await db
      .select({ spentUsd: budgets.spentUsd })
      .from(budgets)
      .where(bucket(month));
    const cap = await projectCap(db, projectId, provider, rule);
    const spentUsd = row?.spentUsd ?? 0;
    const result: BudgetStatus = {
      capUsd: cap,
      spentUsd,
      warning: spentUsd * 100 >= cap * warningPercent,
      exhausted: spentUsd >= cap,
      overrunUsd: overrunMicros / MICROS_PER_USD,
    };
    return result;
  }

  return {
    async reserve(request: BudgetRequest) {
      const worstMicros = boundedMicros(request.worstCaseUsd);
      const month = budgetMonth(now());
      const id = randomUUID();
      const identity = {
        id,
        projectId,
        provider,
        month,
        operation: request.operation,
        queryKey: request.queryKey,
        worstMicros,
      };
      try {
        await db.transaction(async (tx) => {
          const seed = await projectCap(tx, projectId, provider, rule);
          await tx
            .insert(budgets)
            .values({ projectId, provider, month, capUsd: seed })
            .onConflictDoNothing();
          await lockBucket(tx, month);
          const cap = await projectCap(tx, projectId, provider, rule);
          await tx.update(budgets).set({ capUsd: cap }).where(bucket(month));
          const [check] = await tx.execute<AdmissionCheck>(sql`select
              ${budgets.spentUsd} * ${MICROS_PER_USD}
                + coalesce((select sum(${budgetReservations.worstMicros})
                    from ${budgetReservations}
                    where ${budgetReservations.projectId} = ${projectId}
                      and ${budgetReservations.provider} = ${provider}
                      and ${budgetReservations.month} = ${month}
                      and ${budgetReservations.state} = 'open'), 0)
                + ${worstMicros}
              > ${cap}::numeric * ${MICROS_PER_USD} as over,
              clock_timestamp() as at
            from ${budgets}
            where ${bucket(month)}`);
          if (check === undefined || check.over)
            throw new BudgetExceededError(provider, cap);
          const at = new Date(check.at);
          await tx.insert(budgetReservations).values({
            ...identity,
            state: 'open',
            createdAt: at,
            recoverAfter: new Date(at.getTime() + RESERVATION_RECOVERY_MS),
          });
        });
      } catch (error) {
        if (error instanceof BudgetExceededError) throw error;
        const [admitted] = await db
          .select({ id: budgetReservations.id })
          .from(budgetReservations)
          .where(
            and(
              eq(budgetReservations.id, id),
              eq(budgetReservations.projectId, projectId),
              eq(budgetReservations.provider, provider),
              eq(budgetReservations.month, month),
              eq(budgetReservations.operation, request.operation),
              eq(budgetReservations.queryKey, request.queryKey),
              eq(budgetReservations.worstMicros, worstMicros),
              eq(budgetReservations.state, 'open'),
            ),
          );
        if (admitted === undefined) throw error;
      }

      const reservation: BudgetReservation = {
        async settle(actualUsd, basis) {
          const actualMicros = boundedMicros(actualUsd);
          await db.transaction(async (tx) => {
            await lockBucket(tx, month);
            const [row] = await tx
              .select()
              .from(budgetReservations)
              .where(eq(budgetReservations.id, id))
              .for('update');
            let delta = 0;
            if (row?.state === 'open') {
              delta = actualMicros;
              await tx
                .update(budgetReservations)
                .set({
                  state: 'settled',
                  basis,
                  countedMicros: actualMicros,
                  actualMicros,
                  closedAt: sql`clock_timestamp()`,
                })
                .where(eq(budgetReservations.id, id));
            } else if (
              row?.state === 'settled' &&
              row.basis === 'recovered' &&
              row.actualMicros === null &&
              row.countedMicros !== null
            ) {
              const higher = actualMicros > row.countedMicros;
              delta = higher ? actualMicros - row.countedMicros : 0;
              await tx
                .update(budgetReservations)
                .set(
                  higher
                    ? { basis, countedMicros: actualMicros, actualMicros }
                    : { actualMicros },
                )
                .where(eq(budgetReservations.id, id));
            } else throw new Error('Budget reservation already closed');
            if (delta > 0) await addSpend(tx, month, request.queryKey, delta);
          });
          const overrunMicros = Math.max(0, actualMicros - worstMicros);
          if (overrunMicros > 0)
            logger.warn(
              {
                projectId,
                provider,
                operation: request.operation,
                reservedUsd: worstMicros / MICROS_PER_USD,
                actualUsd: actualMicros / MICROS_PER_USD,
              },
              'A paid request cost more than its reservation; the full cost was recorded',
            );
          return status(month, overrunMicros);
        },
        async release() {
          await db.transaction(async (tx) => {
            await lockBucket(tx, month);
            const [released] = await tx
              .update(budgetReservations)
              .set({ state: 'released', closedAt: sql`clock_timestamp()` })
              .where(
                and(
                  eq(budgetReservations.id, id),
                  eq(budgetReservations.state, 'open'),
                ),
              )
              .returning({ id: budgetReservations.id });
            if (released === undefined)
              throw new Error('Budget reservation already closed');
          });
        },
        async closeAfterFailure(failure, spentUsd) {
          try {
            if (spentUsd === 0) await reservation.release();
            else await reservation.settle(spentUsd, 'conservative');
          } catch (accounting) {
            logger.error(
              {
                projectId,
                provider,
                operation: request.operation,
                failure: safeErrorDiagnostic(failure),
                accounting: safeErrorDiagnostic(accounting),
              },
              'A paid request failed and closing its budget reservation also failed',
            );
            throw accounting;
          }
        },
      };
      return reservation;
    },
  };
}
