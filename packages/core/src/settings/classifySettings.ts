import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { resolveConfig } from '../config/resolveConfig.ts';
import { UNREADABLE_SETTINGS } from '../constants.ts';
import type { Db, EnvSource, SettingsHealth } from '../types.ts';
import { invalidSettings } from './invalidSettings.ts';
import { readOperatorSettings } from './readOperatorSettings.ts';
import { readSettings } from './readSettings.ts';

export async function classifySettings(
  db: Db,
  env: EnvSource,
  workspaceId: string,
): Promise<SettingsHealth> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  const [operator, stored] = await Promise.all([
    readOperatorSettings(db),
    readSettings(db, key, workspaceId),
  ]);
  const { revision } = stored;
  if (operator.status === 'pending')
    return { status: 'import-required', revision, problems: [] };
  if (key === undefined && stored.status !== 'none')
    return { status: 'locked', revision, problems: [] };
  if (stored.status === 'unreadable' || operator.status === 'invalid')
    return { status: 'damaged', revision, problems: [UNREADABLE_SETTINGS] };
  const options = stored.status === 'ok' ? stored.options : {};
  const secrets = stored.status === 'ok' ? stored.secrets : {};
  const damaged = invalidSettings({ ...options, ...secrets });
  if (damaged.length > 0)
    return { status: 'damaged', revision, problems: damaged };
  const resolved = resolveConfig(env, operator.settings, options, secrets);
  if (resolved.status === 'invalid')
    return { status: 'damaged', revision, problems: resolved.problems };
  return {
    status: key === undefined ? 'no-key' : 'ok',
    revision,
    problems: [],
  };
}
