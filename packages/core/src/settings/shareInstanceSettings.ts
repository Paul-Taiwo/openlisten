import { sql } from 'drizzle-orm';

import { INSTANCE_SETTINGS_LOCK_KEY } from '../constants.ts';
import type { DbTransaction } from '../types.ts';

export async function shareInstanceSettings(tx: DbTransaction): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock_shared(hashtextextended(${INSTANCE_SETTINGS_LOCK_KEY}, 0))`,
  );
}
