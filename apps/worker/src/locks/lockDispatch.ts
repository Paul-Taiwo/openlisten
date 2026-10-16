import { sql } from 'drizzle-orm';

import type { Transaction } from '../types.ts';

export async function lockDispatch(
  tx: Transaction,
  family: string,
  workspaceId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`dispatch:${family}:${workspaceId}`}, 0))`,
  );
}
