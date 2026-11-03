import { UNVERIFIED_ACCOUNT_MS, schema, type Db } from '@openlisten/core';
import { sql } from 'drizzle-orm';

import { PRUNE_HISTORY_ROWS } from '../constants.ts';

const { memberships, users } = schema;

export async function pruneUnverified(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - UNVERIFIED_ACCOUNT_MS).toISOString();
  const deleted = await db.execute(
    sql`delete from ${users} where ${users.id} in (select u.id from ${users} u where u.email_verified_at is null and u.super_admin = false and u.created_at < ${cutoff}::timestamptz and not exists (select 1 from ${memberships} m where m.user_id = u.id) limit ${PRUNE_HISTORY_ROWS} for update of u skip locked) and ${users.emailVerifiedAt} is null and ${users.superAdmin} = false and ${users.createdAt} < ${cutoff}::timestamptz and not exists (select 1 from ${memberships} m where m.user_id = ${users.id})`,
  );
  return deleted.count;
}
