import { sql } from 'drizzle-orm';

import { INSTANCE_SETTINGS_LOCK_KEY } from '../constants.ts';
import type { DbTransaction } from '../types.ts';

export async function lockInstanceSettings(tx: DbTransaction): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${INSTANCE_SETTINGS_LOCK_KEY}, 0))`,
  );
}
