import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { SETTINGS_KEYS, UNREADABLE_SETTINGS } from '../constants.ts';
import { configSchema } from '../schemas.ts';
import type { Db, SettingsHealth } from '../types.ts';
import { invalidSettings } from './invalidSettings.ts';
import { readSettings } from './readSettings.ts';

export async function classifySettings(
  db: Db,
  env: NodeJS.ProcessEnv,
  workspaceId: string,
): Promise<SettingsHealth> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  const stored = await readSettings(db, key, workspaceId);
  const { revision } = stored;
  if (key === undefined && stored.status !== 'none')
    return { status: 'locked', revision, problems: [] };
  if (stored.status === 'unreadable')
    return { status: 'damaged', revision, problems: [UNREADABLE_SETTINGS] };
  const values = stored.status === 'ok' ? stored.values : {};
  const damaged = invalidSettings(values);
  if (damaged.length > 0)
    return { status: 'damaged', revision, problems: damaged };
  const merged = configSchema.safeParse({ ...env, ...values });
  if (merged.success)
    return {
      status: key === undefined ? 'no-key' : 'ok',
      revision,
      problems: [],
    };
  const problems = [
    ...new Set(merged.error.issues.map((issue) => String(issue.path[0]))),
  ];
  return {
    status: problems.some((name) =>
      SETTINGS_KEYS.some((key) => key === name && values[key] !== undefined),
    )
      ? 'damaged'
      : 'env-invalid',
    revision,
    problems,
  };
}
