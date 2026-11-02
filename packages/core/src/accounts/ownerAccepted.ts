import { and, eq, isNotNull } from 'drizzle-orm';

import { invitations } from '../db/schema.ts';
import type { Db, DbTransaction } from '../types.ts';

export async function ownerAccepted(
  tx: Db | DbTransaction,
  workspaceId: string,
): Promise<boolean> {
  const [accepted] = await tx
    .select({ id: invitations.id })
    .from(invitations)
    .where(
      and(
        eq(invitations.workspaceId, workspaceId),
        eq(invitations.role, 'owner'),
        isNotNull(invitations.acceptedAt),
      ),
    );
  return accepted !== undefined;
}
