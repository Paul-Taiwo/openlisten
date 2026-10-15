import { sql } from 'drizzle-orm';

import { SETTINGS_LOCK_KEY } from '../constants.ts';
import type { DbTransaction } from '../types.ts';

export async function lockSettings(
  tx: DbTransaction,
  workspaceId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${SETTINGS_LOCK_KEY}:${workspaceId}`}, 0))`,
  );
}
