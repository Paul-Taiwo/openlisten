import 'server-only';

import {
  getSpend,
  monthProjection,
  schema,
  capRule,
  sourceInterval,
} from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import {
  BUDGET_PROVIDERS,
  LOCAL_LLM_PROVIDER,
  PERCENT_FULL,
} from '../../constants.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { BudgetData, ReadyConfig } from '../../types.ts';

const { projects, sources } = schema;

export async function getBudget(
  { config, limits }: ReadyConfig,
  projectId: string,
  now: Date,
): Promise<BudgetData> {
  const db = serverDb();
  const [spends, xSources, [caps]] = await Promise.all([
    Promise.all(
      BUDGET_PROVIDERS.map(async (provider) => ({
        provider,
        spend: await getSpend(
          db,
          projectId,
          provider,
          now,
          capRule(provider, config, limits),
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
    db
      .select({ x: projects.xCapUsd, llm: projects.llmBudgetUsd })
      .from(projects)
      .where(eq(projects.id, projectId)),
  ]);
  const cards = spends.map(({ provider, spend }) => {
    const { spentUsd, capUsd } = spend;
    const stored = caps?.[provider] ?? null;
    return {
      provider,
      spentUsd,
      capUsd,
      defaultCapUsd: capRule(provider, config, limits).defaultUsd,
      custom: stored !== null,
      requestedUsd: stored !== null && stored > capUsd ? stored : null,
      projectedUsd: spend.projectedUsd,
      estimatedUsd: spend.estimatedUsd,
      reservedUsd: spend.reservedUsd,
      warning:
        spentUsd * PERCENT_FULL >= capUsd * config.BUDGET_WARNING_PERCENT,
      exhausted: spentUsd >= capUsd,
      local: provider === 'llm' && config.LLM_PROVIDER === LOCAL_LLM_PROVIDER,
    };
  });
  const queries = spends
    .filter(({ provider }) => provider === 'x')
    .flatMap(({ spend }) => Object.entries(spend.perQuery))
    .map(([query, spentUsd]) => ({
      query,
      spentUsd,
      projectedUsd: monthProjection(spentUsd, now),
    }))
    .sort((a, b) => b.spentUsd - a.spentUsd);
  const intervals = xSources.map((source) =>
    source.surgeUntil !== null && source.surgeUntil > now
      ? config.X_SURGE_POLL_INTERVAL_MINUTES
      : sourceInterval('x', source.pollIntervalMinutes, config, limits),
  );
  return {
    cards,
    queries,
    recorded: spends.some(({ spend }) => spend.recorded),
    pollIntervalMinutes: intervals.length === 0 ? null : Math.min(...intervals),
  };
}
