import { sql } from 'drizzle-orm';

import type { Transaction } from '../types.ts';

export async function lockContentHashes(
  tx: Transaction,
  projectId: string,
  hashes: string[],
): Promise<void> {
  for (const hash of [...new Set(hashes)].sort()) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${projectId}:${hash}`}, 0))`,
    );
  }
}
