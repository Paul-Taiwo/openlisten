import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { resolveConfig } from '../config/resolveConfig.ts';
import { UNREADABLE_SETTINGS } from '../constants.ts';
import type { Db, EnvSource, SettingsHealth } from '../types.ts';
import { invalidSettings } from './invalidSettings.ts';
import { readAdminSettings } from './readAdminSettings.ts';
import { readSettings } from './readSettings.ts';
import { workspacePlan } from '../plans/workspacePlan.ts';

export async function classifySettings(
  db: Db,
  env: EnvSource,
  workspaceId: string,
): Promise<SettingsHealth> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  const [adminSettingsState, stored, plan] = await Promise.all([
    readAdminSettings(db),
    readSettings(db, key, workspaceId),
    workspacePlan(db, workspaceId),
  ]);
  const { revision } = stored;
  if (key === undefined && stored.status !== 'none')
    return { status: 'locked', revision, problems: [] };
  if (stored.status === 'unreadable' || adminSettingsState.status === 'invalid')
    return { status: 'damaged', revision, problems: [UNREADABLE_SETTINGS] };
  const options = stored.status === 'ok' ? stored.options : {};
  const secrets = stored.status === 'ok' ? stored.secrets : {};
  const damaged = invalidSettings({ ...options, ...secrets });
  if (damaged.length > 0)
    return { status: 'damaged', revision, problems: damaged };
  const resolved = resolveConfig(
    env,
    adminSettingsState.settings,
    options,
    secrets,
    plan,
  );
  if (resolved.status === 'invalid')
    return { status: 'damaged', revision, problems: resolved.problems };
  return {
    status: key === undefined ? 'no-key' : 'ok',
    revision,
    problems: [],
  };
}
