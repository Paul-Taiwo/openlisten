import { sql } from 'drizzle-orm';

import type { Transaction } from '../types.ts';

export async function lockProjectSpikes(
  tx: Transaction,
  projectId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`spikes:${projectId}`}, 0))`,
  );
}
