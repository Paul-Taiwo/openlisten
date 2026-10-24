import { eq, sql } from 'drizzle-orm';

import { BOOTSTRAP_LOCK, SETTINGS_ROW_ID } from '../constants.ts';
import { instanceState } from '../db/schema.ts';
import type { DbTransaction } from '../types.ts';

export async function lockBootstrap(tx: DbTransaction) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${BOOTSTRAP_LOCK}, 0))`,
  );
  await tx
    .insert(instanceState)
    .values({ id: SETTINGS_ROW_ID })
    .onConflictDoNothing();
  const [state] = await tx
    .select()
    .from(instanceState)
    .where(eq(instanceState.id, SETTINGS_ROW_ID))
    .for('update');
  if (state === undefined) throw new Error('Instance state is missing');
  return state;
}
