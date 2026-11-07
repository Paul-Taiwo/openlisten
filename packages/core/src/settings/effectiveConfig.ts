import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { adminProblems } from '../config/adminProblems.ts';
import { resolveConfig } from '../config/resolveConfig.ts';
import { UNREADABLE_SETTINGS } from '../constants.ts';
import type {
  Db,
  DbTransaction,
  EffectiveConfig,
  EnvSource,
} from '../types.ts';
import { withInstalledPacks } from '../packs/withInstalledPacks.ts';
import { readAdminSettings } from './readAdminSettings.ts';
import { readSettings } from './readSettings.ts';
import { workspacePlan } from '../plans/workspacePlan.ts';

export async function effectiveConfig(
  db: Db | DbTransaction,
  env: EnvSource,
  workspaceId: string,
): Promise<EffectiveConfig> {
  const adminSettingsState = await readAdminSettings(db);
  if (
    adminSettingsState.status === 'invalid' ||
    adminProblems(adminSettingsState.settings).length > 0
  )
    return { status: 'admin-invalid' };
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  const stored = await readSettings(db, key, workspaceId);
  const { revision } = stored;
  if (stored.status === 'unreadable')
    return { status: 'unreadable', revision, problems: [UNREADABLE_SETTINGS] };
  const resolved = resolveConfig(
    env,
    await withInstalledPacks(adminSettingsState.settings),
    stored.status === 'ok' ? stored.options : {},
    stored.status === 'ok' ? stored.secrets : {},
    await workspacePlan(db, workspaceId),
  );
  if (resolved.status === 'invalid')
    return { status: 'invalid', revision, problems: resolved.problems };
  return {
    status: 'ok',
    config: resolved.config,
    limits: resolved.limits,
    plan: resolved.plan,
    revision,
  };
}
