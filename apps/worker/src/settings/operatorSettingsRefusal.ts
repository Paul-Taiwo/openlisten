import { operatorConfig, type Db, type EnvSource } from '@openlisten/core';

import { OPERATOR_SETTINGS_INVALID } from '../constants.ts';

export async function operatorSettingsRefusal(
  db: Db,
  env: EnvSource,
): Promise<string | null> {
  const { status } = await operatorConfig(db, env);
  return status === 'ok' ? null : OPERATOR_SETTINGS_INVALID;
}
