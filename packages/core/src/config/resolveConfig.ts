import { infraEnv } from './infraEnv.ts';
import { configSchema, operatorLimitsSchema } from '../schemas.ts';
import type {
  EnvSource,
  OperatorSettings,
  ResolvedConfig,
  WorkspaceOptions,
  WorkspaceSecrets,
} from '../types.ts';
import { applyLimits } from './applyLimits.ts';
import { limitViolations } from './limitViolations.ts';

export function resolveConfig(
  env: EnvSource,
  operator: OperatorSettings,
  options: WorkspaceOptions,
  secrets: WorkspaceSecrets,
): ResolvedConfig {
  const limits = operatorLimitsSchema.parse(operator.limits);
  const parsed = configSchema.safeParse({
    ...infraEnv(env),
    ...operator.values,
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
    exceeded: limitViolations(parsed.data, limits),
  };
}
