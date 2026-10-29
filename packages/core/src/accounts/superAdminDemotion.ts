import { and, eq, isNull, ne, sql } from 'drizzle-orm';

import { memberships, users } from '../db/schema.ts';
import type { Db, DbTransaction, SuperAdminDemotion } from '../types.ts';
import { tenancyEnabled } from './tenancyEnabled.ts';

export async function superAdminDemotion(
  connection: Db | DbTransaction,
  targetId: string,
): Promise<SuperAdminDemotion> {
  const [other] = await connection
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.superAdmin, true),
        isNull(users.disabledAt),
        ne(users.id, targetId),
      ),
    )
    .limit(1);
  if (other === undefined) return 'last';
  if (tenancyEnabled()) return 'ok';
  const [stranded] = await connection
    .select({ workspaceId: memberships.workspaceId })
    .from(memberships)
    .where(
      and(
        eq(memberships.userId, targetId),
        eq(memberships.role, 'owner'),
        sql`not exists (
          select 1 from ${memberships} peer
          join ${users} owner on owner.id = peer.user_id
          where peer.workspace_id = ${memberships.workspaceId}
            and peer.role = 'owner'
            and peer.user_id <> ${targetId}
            and owner.super_admin
            and owner.disabled_at is null
        )`,
      ),
    )
    .limit(1);
  return stranded === undefined ? 'ok' : 'sole-owner';
}
