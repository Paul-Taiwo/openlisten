import { getSpend, schema, type Config, type Db } from '@openlisten/core';
import { and, eq, gt, inArray } from 'drizzle-orm';

import { MINUTES_PER_HOUR, MS_PER_HOUR, MS_PER_MINUTE } from '../constants.ts';
import type { SpikeSettings, SurgePlan } from '../types.ts';

const { runs, sources } = schema;

export async function planSurge(
  db: Db,
  projectId: string,
  settings: SpikeSettings,
  config: Config,
  now: Date,
): Promise<SurgePlan> {
  const xSources = await db
    .select({ id: sources.id })
    .from(sources)
    .where(
      and(
        eq(sources.projectId, projectId),
        eq(sources.type, 'x'),
        eq(sources.enabled, true),
      ),
    );
  const sourceIds = xSources.map((source) => source.id);
  if (sourceIds.length === 0) return { surge: null, sourceIds };

  const windowRuns = await db
    .select({ costUsd: runs.costUsd })
    .from(runs)
    .where(
      and(
        inArray(runs.sourceId, sourceIds),
        gt(
          runs.startedAt,
          new Date(now.getTime() - settings.windowMinutes * MS_PER_MINUTE),
        ),
      ),
    );
  const hourlyUsd =
    windowRuns.reduce((total, run) => total + run.costUsd, 0) /
    (settings.windowMinutes / MINUTES_PER_HOUR);
  const projectedCostUsd = hourlyUsd * settings.surgeHours;
  const spend = await getSpend(
    db,
    projectId,
    'x',
    now,
    config.X_MONTHLY_CAP_USD,
  );
  const remainingBudgetUsd =
    spend === null
      ? config.X_MONTHLY_CAP_USD
      : Math.max(0, spend.capUsd - spend.spentUsd);
  let fitted = settings.surgeHours;
  if (remainingBudgetUsd === 0) fitted = 0;
  else if (projectedCostUsd > remainingBudgetUsd) {
    fitted = remainingBudgetUsd / hourlyUsd;
  }
  const grantedHours =
    fitted * MINUTES_PER_HOUR < config.X_SURGE_POLL_INTERVAL_MINUTES
      ? 0
      : fitted;
  return {
    surge: {
      requestedHours: settings.surgeHours,
      grantedHours,
      until:
        grantedHours === 0
          ? null
          : new Date(now.getTime() + grantedHours * MS_PER_HOUR),
      projectedCostUsd,
      remainingBudgetUsd,
    },
    sourceIds,
  };
}
