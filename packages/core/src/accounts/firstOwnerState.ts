import { and, eq } from 'drizzle-orm';

import { DEFAULT_WORKSPACE_ID } from '../constants.ts';
import { invitations, memberships, workspaces } from '../db/schema.ts';
import type { Db, DbTransaction, FirstOwnerState } from '../types.ts';
import { ownerAccepted } from './ownerAccepted.ts';

export async function firstOwnerState(
  tx: Db | DbTransaction,
  workspaceId: string,
): Promise<FirstOwnerState> {
  const [workspace] = await tx
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(
      and(eq(workspaces.id, workspaceId), eq(workspaces.status, 'active')),
    );
  if (workspace === undefined) return 'missing';
  if (workspaceId === DEFAULT_WORKSPACE_ID) return 'ineligible';
  const [owner] = await tx
    .select({ id: memberships.userId })
    .from(memberships)
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.role, 'owner'),
      ),
    );
  if (owner !== undefined || (await ownerAccepted(tx, workspaceId)))
    return 'initialized';
  const [onboarding] = await tx
    .select({ id: invitations.id })
    .from(invitations)
    .where(
      and(
        eq(invitations.workspaceId, workspaceId),
        eq(invitations.role, 'owner'),
      ),
    );
  return onboarding === undefined ? 'ineligible' : 'awaiting';
}
