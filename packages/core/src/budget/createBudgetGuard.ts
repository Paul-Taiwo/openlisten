import { and, eq, sql } from 'drizzle-orm';

import { BudgetExceededError } from './budgetExceededError.ts';
import { budgetMonth } from './budgetMonth.ts';
import { budgetRow } from './budgetRow.ts';
import {
  COUNTER_TTL_SECONDS,
  MICROS_PER_USD,
  RESERVE_SCRIPT,
} from '../constants.ts';
import { counterKey } from './counterKey.ts';
import { budgets } from '../db/schema.ts';
import { microsUp } from './microsUp.ts';
import { nanos } from './nanos.ts';
import { projectCap } from './projectCap.ts';
import { safeErrorDiagnostic } from '../logger/safeErrorDiagnostic.ts';
import type {
  BudgetGuard,
  BudgetGuardOptions,
  BudgetReservation,
  BudgetStatus,
} from '../types.ts';

const microsDown = (usd: number) => {
  nanos(usd);
  return Math.floor(usd * MICROS_PER_USD);
};
const usdText = (micros: number) => (micros / MICROS_PER_USD).toFixed(6);

export function createBudgetGuard(options: BudgetGuardOptions): BudgetGuard {
  const {
    db,
    redis,
    projectId,
    provider,
    cap: rule,
    warningPercent,
    logger,
  } = options;
  const { now } = options;

  const status = (
    spentUsd: number,
    cap: number,
    overrunUsd: number,
  ): BudgetStatus => ({
    capUsd: cap,
    spentUsd,
    warning: spentUsd * 100 >= cap * warningPercent,
    exhausted: spentUsd >= cap,
    overrunUsd,
  });

  return {
    async reserve(worstCaseUsd) {
      const worstMicros = microsUp(worstCaseUsd);
      const month = budgetMonth(now());
      const key = counterKey(projectId, provider, month);
      const cap = await projectCap(db, projectId, provider, rule);
      await db
        .insert(budgets)
        .values({ projectId, provider, month, capUsd: cap })
        .onConflictDoUpdate({
          target: [budgets.projectId, budgets.provider, budgets.month],
          set: { capUsd: cap },
        });
      if ((await redis.exists(key)) === 0) {
        const row = await budgetRow(db, projectId, provider, month);
        await redis.set(
          key,
          microsUp(row?.spentUsd ?? 0),
          'EX',
          COUNTER_TTL_SECONDS,
          'NX',
        );
      }
      const reserved = await redis.eval(
        RESERVE_SCRIPT,
        1,
        key,
        worstMicros,
        microsDown(cap),
      );
      if (reserved !== 1) throw new BudgetExceededError(provider, cap);

      let open = true;
      const close = () => {
        if (!open) throw new Error('Budget reservation already closed');
        open = false;
      };
      const reservation: BudgetReservation = {
        async settle(actualUsd, queryKey) {
          const actualMicros = microsUp(actualUsd);
          close();
          const actual = usdText(actualMicros);
          const [row] = await db
            .update(budgets)
            .set({
              spentUsd: sql`${budgets.spentUsd} + ${actual}::numeric`,
              perQuery: sql`jsonb_set(${budgets.perQuery}, ARRAY[${queryKey}]::text[], to_jsonb(coalesce((${budgets.perQuery} ->> ${queryKey})::numeric, 0) + ${actual}::numeric))`,
            })
            .where(
              and(
                eq(budgets.projectId, projectId),
                eq(budgets.provider, provider),
                eq(budgets.month, month),
              ),
            )
            .returning({ spentUsd: budgets.spentUsd });
          if (!row) throw new Error('Budget row disappeared during a request');
          await redis.incrby(key, actualMicros - worstMicros);
          const overrunMicros = Math.max(0, actualMicros - worstMicros);
          if (overrunMicros > 0)
            logger.warn(
              {
                projectId,
                provider,
                reservedUsd: worstMicros / MICROS_PER_USD,
                actualUsd: actualMicros / MICROS_PER_USD,
              },
              'A paid request cost more than its reservation; the full cost was recorded',
            );
          return status(
            row.spentUsd,
            await projectCap(db, projectId, provider, rule),
            overrunMicros / MICROS_PER_USD,
          );
        },
        async release() {
          close();
          await redis.incrby(key, -worstMicros);
        },
        async closeAfterFailure(failure, spentUsd, queryKey, operation) {
          try {
            if (spentUsd === 0) await reservation.release();
            else await reservation.settle(spentUsd, queryKey);
          } catch (accounting) {
            logger.error(
              {
                projectId,
                provider,
                operation,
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
