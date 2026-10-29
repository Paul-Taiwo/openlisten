import { randomBytes } from 'node:crypto';

import { ACCOUNT_TOKEN_BYTES, INVITATION_TTL_MS } from '../constants.ts';
import { invitations } from '../db/schema.ts';
import type { DbTransaction, OwnerInvitationRequest } from '../types.ts';
import { accountDigest } from './accountDigest.ts';

export async function issueOwnerInvitation(
  tx: DbTransaction,
  { workspaceId, email, issuer, now }: OwnerInvitationRequest,
) {
  const token = randomBytes(ACCOUNT_TOKEN_BYTES).toString('base64url');
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
  const [invitation] = await tx
    .insert(invitations)
    .values({
      workspaceId,
      email,
      role: 'owner',
      tokenDigest: accountDigest(token),
      invitedBy: issuer,
      createdAt: now,
      expiresAt,
    })
    .returning({ id: invitations.id });
  if (invitation === undefined) throw new Error('Invitation was not created');
  return { id: invitation.id, token, expiresAt };
}
