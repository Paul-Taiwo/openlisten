import { and, eq, gt, isNull, type SQL } from 'drizzle-orm';

import { invitations, memberships, users, workspaces } from '../db/schema.ts';
import type { Db, DbTransaction } from '../types.ts';
import { ownerAccepted } from './ownerAccepted.ts';

async function firstOwnerOpen(
  tx: Db | DbTransaction,
  workspaceId: string,
  issuer: string,
) {
  const [liveIssuer] = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.id, issuer),
        eq(users.superAdmin, true),
        isNull(users.disabledAt),
      ),
    );
  if (liveIssuer === undefined) return false;
  const [owner] = await tx
    .select({ id: memberships.userId })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.role, 'owner'),
        isNull(users.disabledAt),
      ),
    );
  if (owner !== undefined) return false;
  return !(await ownerAccepted(tx, workspaceId));
}

export async function liveInvitation(
  tx: Db | DbTransaction,
  match: SQL,
  now: Date,
) {
  const [row] = await tx
    .select({
      id: invitations.id,
      workspaceId: invitations.workspaceId,
      workspaceName: workspaces.name,
      email: invitations.email,
      role: invitations.role,
      invitedBy: invitations.invitedBy,
    })
    .from(invitations)
    .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
    .where(
      and(
        match,
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, now),
        eq(workspaces.status, 'active'),
      ),
    );
  if (row === undefined || row.invitedBy === null) return null;
  if (row.role === 'owner')
    return (await firstOwnerOpen(tx, row.workspaceId, row.invitedBy))
      ? row
      : null;
  const [inviter] = await tx
    .select({ role: memberships.role })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.workspaceId, row.workspaceId),
        eq(memberships.userId, row.invitedBy),
        eq(memberships.role, 'owner'),
        isNull(users.disabledAt),
      ),
    );
  return inviter === undefined ? null : row;
}
