import { infraEnv } from '../config/infraEnv.ts';
import { applyLimits } from '../config/applyLimits.ts';
import { adminProblems } from '../config/adminProblems.ts';
import { configSchema, adminLimitsSchema } from '../schemas.ts';
import type { Db, DbTransaction, EnvSource, AdminConfig } from '../types.ts';
import { withInstalledPacks } from '../packs/withInstalledPacks.ts';
import { readAdminSettings } from './readAdminSettings.ts';

export async function adminConfig(
  db: Db | DbTransaction,
  env: EnvSource,
): Promise<AdminConfig> {
  const adminSettingsState = await readAdminSettings(db);
  if (
    adminSettingsState.status === 'invalid' ||
    adminProblems(adminSettingsState.settings).length > 0
  )
    return { status: 'admin-invalid' };
  const { values } = await withInstalledPacks(adminSettingsState.settings);
  const parsed = configSchema.safeParse({ ...infraEnv(env), ...values });
  if (!parsed.success) return { status: 'admin-invalid' };
  const limits = adminLimitsSchema.parse(adminSettingsState.settings.limits);
  return { status: 'ok', config: applyLimits(parsed.data, limits), limits };
}
