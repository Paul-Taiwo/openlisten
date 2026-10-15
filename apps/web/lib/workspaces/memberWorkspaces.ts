import 'server-only';

import { schema, type Db, type DbTransaction } from '@openlisten/core';
import { and, asc, eq, isNull } from 'drizzle-orm';

import type { MemberWorkspace } from '../types.ts';

const { memberships, users, workspaces } = schema;

export async function memberWorkspaces(
  db: Db | DbTransaction,
  userId: string,
): Promise<MemberWorkspace[]> {
  return db
    .select({
      id: workspaces.id,
      name: workspaces.name,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(workspaces.status, 'active'),
        isNull(users.disabledAt),
      ),
    )
    .orderBy(asc(workspaces.name), asc(workspaces.id));
}
