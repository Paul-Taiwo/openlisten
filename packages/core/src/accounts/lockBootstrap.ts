import { eq, sql } from 'drizzle-orm';

import { BOOTSTRAP_LOCK, SETTINGS_ROW_ID } from '../constants.ts';
import { adminState } from '../db/schema.ts';
import type { DbTransaction } from '../types.ts';

export async function lockBootstrap(tx: DbTransaction) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${BOOTSTRAP_LOCK}, 0))`,
  );
  await tx
    .insert(adminState)
    .values({ id: SETTINGS_ROW_ID })
    .onConflictDoNothing();
  const [state] = await tx
    .select()
    .from(adminState)
    .where(eq(adminState.id, SETTINGS_ROW_ID))
    .for('update');
  if (state === undefined) throw new Error('Admin state is missing');
  return state;
}
