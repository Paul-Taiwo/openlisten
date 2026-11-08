import { and, eq, isNull } from 'drizzle-orm';

import { invitations, memberships, securityEvents } from '../db/schema.ts';
import type { DbTransaction } from '../types.ts';
import { liveInvitation } from './liveInvitation.ts';

export async function joinInvitation(
  tx: DbTransaction,
  userId: string,
  invitationId: string,
  now: Date,
): Promise<void> {
  const [awaiting] = await tx
    .select({ id: invitations.id })
    .from(invitations)
    .where(
      and(
        eq(invitations.id, invitationId),
        eq(invitations.acceptedBy, userId),
        isNull(invitations.acceptedAt),
      ),
    )
    .for('update');
  if (awaiting === undefined) return;
  const row = await liveInvitation(tx, eq(invitations.id, awaiting.id), now);
  if (row === null) return;
  await tx
    .insert(memberships)
    .values({
      workspaceId: row.workspaceId,
      userId,
      role: row.role,
      createdAt: now,
    })
    .onConflictDoNothing();
  await tx
    .update(invitations)
    .set({ acceptedAt: now })
    .where(eq(invitations.id, row.id));
  await tx.insert(securityEvents).values({
    at: now,
    actorUserId: userId,
    workspaceId: row.workspaceId,
    operation: 'invitation.accepted',
    result: 'ok',
    targetType: 'invitation',
    targetId: row.id,
  });
}
