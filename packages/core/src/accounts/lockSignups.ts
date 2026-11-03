import { sql } from 'drizzle-orm';

import { SIGNUP_LOCK } from '../constants.ts';
import type { DbTransaction } from '../types.ts';

export async function lockSignups(tx: DbTransaction) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${SIGNUP_LOCK}, 0))`,
  );
}
