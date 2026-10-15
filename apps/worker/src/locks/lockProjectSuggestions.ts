import { sql } from 'drizzle-orm';

import type { Transaction } from '../types.ts';

export async function lockProjectSuggestions(
  tx: Transaction,
  projectId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`suggest:${projectId}`}, 0))`,
  );
}
