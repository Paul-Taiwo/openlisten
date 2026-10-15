import {
  effectiveConfig,
  upgradeSettings,
  type Db,
  type EffectiveConfig,
  type Logger,
} from '@openlisten/core';

export async function loadSettings(
  db: Db,
  env: NodeJS.ProcessEnv,
  logger: Logger,
): Promise<EffectiveConfig> {
  const outcome = await upgradeSettings(db, env);
  logger.info({ outcome }, 'Stored settings checked');
  return effectiveConfig(db, env);
}
