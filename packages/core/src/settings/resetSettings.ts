import { sql } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { SETTINGS_LOCK_KEY, SETTINGS_ROW_ID } from '../constants.ts';
import { encryptSecret } from '../crypto/encryptSecret.ts';
import { settings } from '../db/schema.ts';
import type { Db } from '../types.ts';
import { settingsRevision } from './settingsRevision.ts';

export async function resetSettings(
  db: Db,
  env: NodeJS.ProcessEnv,
  now: Date,
  revision: number,
): Promise<'ok' | 'no-key' | 'conflict'> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return 'no-key';
  const value = encryptSecret(JSON.stringify({}), key);
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${SETTINGS_LOCK_KEY}, 0))`,
    );
    if ((await settingsRevision(tx)) !== revision) return 'conflict';
    await tx
      .insert(settings)
      .values({ id: SETTINGS_ROW_ID, value, revision: 1, updatedAt: now })
      .onConflictDoUpdate({
        target: settings.id,
        set: { value, revision: sql`${settings.revision} + 1`, updatedAt: now },
      });
    return 'ok';
  });
}
