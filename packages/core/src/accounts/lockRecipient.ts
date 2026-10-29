import { sql } from 'drizzle-orm';

import { RECIPIENT_LOCK } from '../constants.ts';
import type { DbTransaction } from '../types.ts';

export async function lockRecipient(tx: DbTransaction, email: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${RECIPIENT_LOCK + email.toLowerCase()}, 0))`,
  );
}
