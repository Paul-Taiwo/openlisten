import type { Db } from '@openlisten/core';
import { sql } from 'drizzle-orm';

type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];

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
