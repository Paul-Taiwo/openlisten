import { infraEnv } from './infraEnv.ts';
import { configSchema, adminLimitsSchema } from '../schemas.ts';
import type {
  EnvSource,
  AdminSettings,
  PlanId,
  ResolvedConfig,
  WorkspaceOptions,
  WorkspaceSecrets,
} from '../types.ts';
import { planLimits } from '../plans/planLimits.ts';
import { applyLimits } from './applyLimits.ts';
import { limitViolations } from './limitViolations.ts';

export function resolveConfig(
  env: EnvSource,
  adminSettings: AdminSettings,
  options: WorkspaceOptions,
  secrets: WorkspaceSecrets,
  planId: PlanId,
): ResolvedConfig {
  const base = adminLimitsSchema.parse(adminSettings.limits);
  const plan = planLimits(planId, adminSettings);
  const limits =
    plan === null
      ? base
      : {
          ...base,
          POLL_INTERVAL_FLOOR_MINUTES: Math.max(
            base.POLL_INTERVAL_FLOOR_MINUTES,
            plan.pollFloorMinutes,
          ),
        };
  const parsed = configSchema.safeParse({
    ...infraEnv(env),
    ...adminSettings.values,
    ...options,
    ...secrets,
  });
  if (!parsed.success)
    return {
      status: 'invalid',
      problems: [
        ...new Set(parsed.error.issues.map((issue) => String(issue.path[0]))),
      ],
    };
  if (!limits.JEV_MODELS.includes(parsed.data.JEV_MODEL))
    return { status: 'invalid', problems: ['JEV_MODEL'] };
  return {
    status: 'ok',
    config: applyLimits(parsed.data, limits),
    limits,
    plan,
    exceeded: limitViolations(parsed.data, limits),
  };
}
