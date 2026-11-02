import { adminConfig, type Db, type EnvSource } from '@openlisten/core';

import { ADMIN_SETTINGS_INVALID } from '../constants.ts';

export async function adminSettingsRefusal(
  db: Db,
  env: EnvSource,
): Promise<string | null> {
  const { status } = await adminConfig(db, env);
  return status === 'ok' ? null : ADMIN_SETTINGS_INVALID;
}
