import { sql } from 'drizzle-orm';

import { SUPER_ADMIN_LOCK } from '../constants.ts';
import type { DbTransaction } from '../types.ts';

export async function lockSuperAdmins(tx: DbTransaction) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${SUPER_ADMIN_LOCK}, 0))`,
  );
}
