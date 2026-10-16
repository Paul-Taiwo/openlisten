import 'server-only';

import { budgetMonth, schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { BUDGET_PROVIDERS } from '../constants.ts';
import { serverDb } from '../server/serverDb.ts';
import type { RecordedSpend } from '../types.ts';

const { budgets } = schema;

export async function recordedSpend(
  projectId: string,
  now: Date,
): Promise<RecordedSpend> {
  const rows = await serverDb()
    .select()
    .from(budgets)
    .where(
      and(
        eq(budgets.projectId, projectId),
        eq(budgets.month, budgetMonth(now)),
      ),
    );
  return {
    providers: BUDGET_PROVIDERS.map((provider) => ({
      provider,
      spentUsd: rows.find((row) => row.provider === provider)?.spentUsd ?? 0,
    })),
    queries: rows
      .filter((row) => row.provider === 'x')
      .flatMap((row) => Object.entries(row.perQuery))
      .map(([query, spentUsd]) => ({ query, spentUsd }))
      .sort((a, b) => b.spentUsd - a.spentUsd),
  };
}
