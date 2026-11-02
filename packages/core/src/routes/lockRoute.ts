import { sql } from 'drizzle-orm';

import type { DbTransaction } from '../types.ts';

export async function lockRoute(
  tx: DbTransaction,
  routeId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`route:${routeId}`}, 0))`,
  );
}
