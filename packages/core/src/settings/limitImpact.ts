import { eq, gt, lt, or } from 'drizzle-orm';

import { infraEnv } from '../config/infraEnv.ts';
import { limitViolations } from '../config/limitViolations.ts';
import {
  projects,
  sources,
  workspaceSettings,
  workspaces,
} from '../db/schema.ts';
import { configSchema, workspaceOptionsSchema } from '../schemas.ts';
import type {
  Db,
  EnvSource,
  LimitImpact,
  OperatorLimits,
  OperatorValues,
} from '../types.ts';

export async function limitImpact(
  db: Db,
  env: EnvSource,
  values: OperatorValues,
  limits: OperatorLimits,
): Promise<LimitImpact> {
  const [rows, capped, slow] = await Promise.all([
    db
      .select({ options: workspaceSettings.options })
      .from(workspaces)
      .leftJoin(
        workspaceSettings,
        eq(workspaceSettings.workspaceId, workspaces.id),
      ),
    db
      .select({ id: projects.id })
      .from(projects)
      .where(
        or(
          gt(projects.xCapUsd, limits.X_MONTHLY_CAP_MAX_USD),
          gt(projects.llmBudgetUsd, limits.LLM_MONTHLY_BUDGET_MAX_USD),
        ),
      ),
    db
      .select({ id: sources.id })
      .from(sources)
      .where(
        lt(sources.pollIntervalMinutes, limits.POLL_INTERVAL_FLOOR_MINUTES),
      ),
  ]);
  const violations = rows.flatMap(({ options }) => {
    const plain = workspaceOptionsSchema.safeParse(options ?? {});
    if (!plain.success) return [];
    const parsed = configSchema.safeParse({
      ...infraEnv(env),
      ...values,
      ...plain.data,
    });
    return parsed.success ? [limitViolations(parsed.data, limits)] : [];
  });
  return {
    workspaces: violations.filter((keys) =>
      keys.some((key) => key !== 'JEV_MODEL'),
    ).length,
    projects: capped.length,
    sources: slow.length,
    unavailableModels: violations.filter((keys) => keys.includes('JEV_MODEL'))
      .length,
  };
}
