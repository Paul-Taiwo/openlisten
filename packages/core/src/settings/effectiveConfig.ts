import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { operatorProblems } from '../config/operatorProblems.ts';
import { resolveConfig } from '../config/resolveConfig.ts';
import { UNREADABLE_SETTINGS } from '../constants.ts';
import type {
  Db,
  DbTransaction,
  EffectiveConfig,
  EnvSource,
} from '../types.ts';
import { readOperatorSettings } from './readOperatorSettings.ts';
import { readSettings } from './readSettings.ts';

export async function effectiveConfig(
  db: Db | DbTransaction,
  env: EnvSource,
  workspaceId: string,
): Promise<EffectiveConfig> {
  const operator = await readOperatorSettings(db);
  if (operator.status === 'pending') return { status: 'import-required' };
  if (
    operator.status === 'invalid' ||
    operatorProblems(operator.settings).length > 0
  )
    return { status: 'operator-invalid' };
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  const stored = await readSettings(db, key, workspaceId);
  const { revision } = stored;
  if (stored.status === 'unreadable')
    return { status: 'unreadable', revision, problems: [UNREADABLE_SETTINGS] };
  const resolved = resolveConfig(
    env,
    operator.settings,
    stored.status === 'ok' ? stored.options : {},
    stored.status === 'ok' ? stored.secrets : {},
  );
  if (resolved.status === 'invalid')
    return { status: 'invalid', revision, problems: resolved.problems };
  return {
    status: 'ok',
    config: resolved.config,
    limits: resolved.limits,
    revision,
  };
}
