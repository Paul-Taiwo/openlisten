import { testEnv } from './testEnv.ts';
import { infraEnv } from '../config/infraEnv.ts';
import { importSettings } from '../settings/importSettings.ts';
import type { Db, EnvSource } from '../types.ts';

export async function initializeSettings(
  db: Db,
  env: EnvSource = testEnv(),
): Promise<void> {
  const outcome = await importSettings(db, infraEnv(env), {
    dryRun: false,
    now: new Date(),
    limits: {},
  });
  if (outcome.status !== 'done' && outcome.status !== 'already')
    throw new Error(`Settings fixture failed: ${outcome.status}`);
}
