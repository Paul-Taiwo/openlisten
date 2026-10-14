import 'server-only';

import { getSpend, monthProjection, schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import {
  BUDGET_PROVIDERS,
  LOCAL_LLM_PROVIDER,
  PERCENT_FULL,
} from '../constants.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import type { BudgetData } from '../types.ts';
import { envCap } from './envCap.ts';

const { sources } = schema;

export async function budgetData(
  projectId: string,
  now: Date,
): Promise<BudgetData> {
  const db = serverDb();
  const config = serverConfig();
  const [spends, xSources] = await Promise.all([
    Promise.all(
      BUDGET_PROVIDERS.map(async (provider) => ({
        provider,
        spend: await getSpend(
          db,
          projectId,
          provider,
          now,
          envCap(provider, config),
        ),
      })),
    ),
    db
      .select({
        pollIntervalMinutes: sources.pollIntervalMinutes,
        surgeUntil: sources.surgeUntil,
      })
      .from(sources)
      .where(
        and(
          eq(sources.projectId, projectId),
          eq(sources.type, 'x'),
          eq(sources.enabled, true),
        ),
      ),
  ]);
  const cards = spends.map(({ provider, spend }) => {
    const spentUsd = spend === null ? 0 : spend.spentUsd;
    const capUsd = spend === null ? envCap(provider, config) : spend.capUsd;
    return {
      provider,
      spentUsd,
      capUsd,
      envCapUsd: envCap(provider, config),
      projectedUsd: spend === null ? 0 : spend.projectedUsd,
      warning:
        spentUsd * PERCENT_FULL >= capUsd * config.BUDGET_WARNING_PERCENT,
      exhausted: spentUsd >= capUsd,
      local: provider === 'llm' && config.LLM_PROVIDER === LOCAL_LLM_PROVIDER,
    };
  });
  const queries = spends
    .filter(({ provider }) => provider === 'x')
    .flatMap(({ spend }) =>
      spend === null ? [] : Object.entries(spend.perQuery),
    )
    .map(([query, spentUsd]) => ({
      query,
      spentUsd,
      projectedUsd: monthProjection(spentUsd, now),
    }))
    .sort((a, b) => b.spentUsd - a.spentUsd);
  const intervals = xSources.map((source) =>
    source.surgeUntil !== null && source.surgeUntil > now
      ? config.X_SURGE_POLL_INTERVAL_MINUTES
      : source.pollIntervalMinutes,
  );
  return {
    cards,
    queries,
    recorded: spends.some(({ spend }) => spend !== null),
    pollIntervalMinutes: intervals.length === 0 ? null : Math.min(...intervals),
  };
}
