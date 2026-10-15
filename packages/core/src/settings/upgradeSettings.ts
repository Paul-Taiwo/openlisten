import { eq } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import {
  BOUND_SECRET_VERSION,
  ENCRYPTED_SECRET_VERSION,
  SETTINGS_ROW_ID,
} from '../constants.ts';
import { decryptSecret } from '../crypto/decryptSecret.ts';
import { settings } from '../db/schema.ts';
import { settingsValuesSchema } from '../schemas.ts';
import type { Db, SettingsUpgrade, SettingsValues } from '../types.ts';
import { lockSettings } from './lockSettings.ts';
import { sealSettings } from './sealSettings.ts';

function openLegacy(value: string, key: string): SettingsValues | null {
  try {
    const parsed = settingsValuesSchema.safeParse(
      JSON.parse(decryptSecret(value, key)),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function upgradeSettings(
  db: Db,
  env: NodeJS.ProcessEnv,
): Promise<SettingsUpgrade> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return 'no-key';
  return db.transaction(async (tx) => {
    await lockSettings(tx);
    const [row] = await tx
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.id, SETTINGS_ROW_ID))
      .for('update');
    if (row === undefined) return 'none';
    const [version] = row.value.split('.');
    if (version === BOUND_SECRET_VERSION) return 'current';
    if (version !== ENCRYPTED_SECRET_VERSION) return 'unreadable';
    const values = openLegacy(row.value, key);
    if (values === null) return 'unreadable';
    await tx
      .update(settings)
      .set({ value: sealSettings(values, key) })
      .where(eq(settings.id, SETTINGS_ROW_ID));
    return 'upgraded';
  });
}
