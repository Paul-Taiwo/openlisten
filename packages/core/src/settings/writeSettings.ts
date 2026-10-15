import { eq } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { SETTINGS_KEYS, SETTINGS_ROW_ID } from '../constants.ts';
import { encryptSecret } from '../crypto/encryptSecret.ts';
import { settings } from '../db/schema.ts';
import { configSchema } from '../schemas.ts';
import type {
  Db,
  SettingsChange,
  SettingsValues,
  SettingsWriteOutcome,
  SettingsWriteSteps,
} from '../types.ts';
import { decodeSettings } from './decodeSettings.ts';
import { invalidSettings } from './invalidSettings.ts';
import { lockSettings } from './lockSettings.ts';
import { stopXSources } from './stopXSources.ts';

export async function writeSettings(
  db: Db,
  env: NodeJS.ProcessEnv,
  change: SettingsChange,
  now: Date,
  steps: SettingsWriteSteps,
): Promise<SettingsWriteOutcome> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return 'no-key';
  return db.transaction(async (tx) => {
    await lockSettings(tx);
    const [row] = await tx
      .select()
      .from(settings)
      .where(eq(settings.id, SETTINGS_ROW_ID))
      .for('update');
    const revision = row?.revision ?? 0;
    if (revision !== change.revision) return 'conflict';
    const current = row === undefined ? {} : decodeSettings(row.value, key);
    if (current === null) return 'unreadable';
    const requested =
      Object.keys(change.set).length > 0 || change.clear.length > 0;
    if (requested && !(await steps.authorize())) return 'password';
    const merged: SettingsValues = Object.fromEntries(
      Object.entries({ ...current, ...change.set }).filter(
        ([name]) => !change.clear.some((cleared) => cleared === name),
      ),
    );
    if (invalidSettings(merged).length > 0) return 'invalid';
    const changed = SETTINGS_KEYS.some(
      (name) => current[name] !== merged[name],
    );
    const config = configSchema.safeParse({ ...env, ...merged });
    if (!config.success) return 'invalid';
    if (steps.apply !== undefined && !(await steps.apply(tx, config.data)))
      return 'failed';
    if (
      change.clear.includes('X_BEARER_TOKEN') ||
      config.data.X_BEARER_TOKEN === undefined
    )
      await stopXSources(tx);
    if (!changed) return 'ok';
    const value = encryptSecret(JSON.stringify(merged), key);
    await tx
      .insert(settings)
      .values({
        id: SETTINGS_ROW_ID,
        value,
        revision: revision + 1,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: settings.id,
        set: { value, revision: revision + 1, updatedAt: now },
      });
    return 'ok';
  });
}
