import { sql } from 'drizzle-orm';

import { MEMBERS_LOCK_PREFIX } from '../constants.ts';
import type { DbTransaction } from '../types.ts';

export async function lockWorkspaceMembers(
  tx: DbTransaction,
  workspaceId: string,
) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${MEMBERS_LOCK_PREFIX + workspaceId}, 0))`,
  );
}
