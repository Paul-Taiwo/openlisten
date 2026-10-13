import { and, eq, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';

import type { Db } from './db/client.ts';
import { budgets } from './db/schema.ts';

export type BudgetProvider = 'x' | 'llm';

export interface BudgetStatus {
  capUsd: number;
  spentUsd: number;
  warning: boolean;
  exhausted: boolean;
}

export interface BudgetReservation {
  settle(actualUsd: number, queryKey: string): Promise<BudgetStatus>;
  release(): Promise<void>;
}

export interface BudgetGuard {
  reserve(worstCaseUsd: number): Promise<BudgetReservation>;
}

export interface Spend {
  capUsd: number;
  spentUsd: number;
  perQuery: Record<string, number>;
  projectedUsd: number;
}

export class BudgetExceededError extends Error {
  constructor(
    readonly provider: BudgetProvider,
    readonly capUsd: number,
  ) {
    super(`Monthly ${provider} budget of $${String(capUsd)} would be exceeded`);
    this.name = 'BudgetExceededError';
  }
}

interface BudgetGuardOptions {
  db: Db;
  redis: Redis;
  projectId: string;
  provider: BudgetProvider;
  capUsd: number;
  warningPercent: number;
  now?: () => Date;
}

const MICROS_PER_USD = 1_000_000;
const COUNTER_TTL_SECONDS = 40 * 24 * 60 * 60;
const RESERVE_SCRIPT = `
local used = tonumber(redis.call('GET', KEYS[1]))
if used + tonumber(ARGV[1]) > tonumber(ARGV[2]) then return 0 end
redis.call('INCRBY', KEYS[1], ARGV[1])
return 1
`;

const RAISE_SCRIPT = `
local used = tonumber(redis.call('GET', KEYS[1]) or '-1')
if used < tonumber(ARGV[1]) then
  redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
end
return 1
`;

const NANOS_PER_MICRO = 1000;

function nanos(usd: number): number {
  if (!Number.isFinite(usd) || usd < 0) {
    throw new RangeError('Budget amounts must be finite and not negative');
  }
  return Math.round(usd * MICROS_PER_USD * NANOS_PER_MICRO);
}

const microsUp = (usd: number) => {
  const micros = Math.ceil(nanos(usd) / NANOS_PER_MICRO);
  return usd > 0 ? Math.max(1, micros) : 0;
};
const microsDown = (usd: number) => {
  nanos(usd);
  return Math.floor(usd * MICROS_PER_USD);
};
const usdText = (micros: number) => (micros / MICROS_PER_USD).toFixed(6);

export function budgetMonth(date: Date): string {
  return date.toISOString().slice(0, 7);
}

function counterKey(
  projectId: string,
  provider: BudgetProvider,
  month: string,
) {
  return `budget:${projectId}:${provider}:${month}`;
}

async function budgetRow(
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

export function createBudgetGuard(options: BudgetGuardOptions): BudgetGuard {
  const { db, redis, projectId, provider, capUsd, warningPercent } = options;
  const now = options.now ?? (() => new Date());

  const status = (spentUsd: number, cap: number): BudgetStatus => ({
    capUsd: cap,
    spentUsd,
    warning: spentUsd * 100 >= cap * warningPercent,
    exhausted: spentUsd >= cap,
  });

  return {
    async reserve(worstCaseUsd) {
      const worstMicros = microsUp(worstCaseUsd);
      const month = budgetMonth(now());
      const key = counterKey(projectId, provider, month);
      await db
        .insert(budgets)
        .values({ projectId, provider, month, capUsd })
        .onConflictDoUpdate({
          target: [budgets.projectId, budgets.provider, budgets.month],
          set: { capUsd },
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
        microsDown(capUsd),
      );
      if (reserved !== 1) throw new BudgetExceededError(provider, capUsd);

      let open = true;
      const close = () => {
        if (!open) throw new Error('Budget reservation already closed');
        open = false;
      };
      return {
        async settle(actualUsd, queryKey) {
          const actualMicros = microsUp(actualUsd);
          if (actualMicros > worstMicros) {
            throw new RangeError('Settled amount exceeds the reservation');
          }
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
            .returning({ spentUsd: budgets.spentUsd, capUsd: budgets.capUsd });
          if (!row) throw new Error('Budget row disappeared during a request');
          await redis.incrby(key, actualMicros - worstMicros);
          return status(row.spentUsd, row.capUsd);
        },
        async release() {
          close();
          await redis.incrby(key, -worstMicros);
        },
      };
    },
  };
}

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
