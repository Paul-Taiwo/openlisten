import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { UNREADABLE_SETTINGS } from '../constants.ts';
import { configSchema } from '../schemas.ts';
import type { Db, DbTransaction, EffectiveConfig } from '../types.ts';
import { readSettings } from './readSettings.ts';

export async function effectiveConfig(
  db: Db | DbTransaction,
  env: NodeJS.ProcessEnv,
  workspaceId: string,
): Promise<EffectiveConfig> {
  const base = loadBootstrapConfig(env);
  const stored = await readSettings(db, base.ENCRYPTION_KEY, workspaceId);
  const { revision } = stored;
  if (stored.status === 'unreadable')
    return {
      status: 'unreadable',
      config: base,
      revision,
      problems: [UNREADABLE_SETTINGS],
    };
  const merged = configSchema.safeParse({
    ...env,
    ...(stored.status === 'ok' ? stored.values : {}),
  });
  if (!merged.success)
    return {
      status: 'unreadable',
      config: base,
      revision,
      problems: [
        ...new Set(merged.error.issues.map((issue) => String(issue.path[0]))),
      ],
    };
  return { status: 'ok', config: merged.data, revision, problems: [] };
}
