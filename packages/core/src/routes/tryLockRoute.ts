import { sql } from 'drizzle-orm';

import type { DbTransaction } from '../types.ts';

export async function tryLockRoute(
  tx: DbTransaction,
  routeId: string,
): Promise<boolean> {
  const [row] = await tx.execute<{ locked: boolean }>(
    sql`select pg_try_advisory_xact_lock(hashtextextended(${`route:${routeId}`}, 0)) as locked`,
  );
  return row?.locked === true;
}
