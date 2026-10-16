import { infraEnv } from '../config/infraEnv.ts';
import { applyLimits } from '../config/applyLimits.ts';
import { operatorProblems } from '../config/operatorProblems.ts';
import { configSchema, operatorLimitsSchema } from '../schemas.ts';
import type { Db, DbTransaction, EnvSource, OperatorConfig } from '../types.ts';
import { readOperatorSettings } from './readOperatorSettings.ts';

export async function operatorConfig(
  db: Db | DbTransaction,
  env: EnvSource,
): Promise<OperatorConfig> {
  const operator = await readOperatorSettings(db);
  if (operator.status === 'pending') return { status: 'import-required' };
  if (
    operator.status === 'invalid' ||
    operatorProblems(operator.settings).length > 0
  )
    return { status: 'operator-invalid' };
  const parsed = configSchema.safeParse({
    ...infraEnv(env),
    ...operator.settings.values,
  });
  if (!parsed.success) return { status: 'operator-invalid' };
  const limits = operatorLimitsSchema.parse(operator.settings.limits);
  return { status: 'ok', config: applyLimits(parsed.data, limits), limits };
}
