import { operatorConfig, type Db, type EnvSource } from '@openlisten/core';

import { IMPORT_REQUIRED, OPERATOR_SETTINGS_INVALID } from '../constants.ts';

export async function operatorSettingsRefusal(
  db: Db,
  env: EnvSource,
): Promise<string | null> {
  const { status } = await operatorConfig(db, env);
  if (status === 'import-required') return IMPORT_REQUIRED;
  return status === 'ok' ? null : OPERATOR_SETTINGS_INVALID;
}
