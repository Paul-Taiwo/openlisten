import { sql } from 'drizzle-orm';

import { ADMIN_SETTINGS_LOCK_KEY } from '../constants.ts';
import type { DbTransaction } from '../types.ts';

export async function lockAdminSettings(tx: DbTransaction): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${ADMIN_SETTINGS_LOCK_KEY}, 0))`,
  );
}
