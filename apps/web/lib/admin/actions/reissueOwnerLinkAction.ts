'use server';

import { logAccountFailure } from '../../accounts/logAccountFailure.ts';
import { actionOrigin } from '../../auth/actionOrigin.ts';
import { currentActor } from '../../auth/currentActor.ts';
import { stepUpProof } from '../../auth/stepUpProof.ts';
import { superAdminHolder } from '../../auth/superAdminHolder.ts';
import { ownerInviteUrl } from '../ownerInviteUrl.ts';
import { serverAccountAdmin } from '../../server/serverAccountAdmin.ts';
import type { OwnerLinkResult } from '../../types.ts';

export async function reissueOwnerLinkAction(
  input: unknown,
  password: unknown,
): Promise<OwnerLinkResult> {
  try {
    if (!(await actionOrigin())) return { status: 'failed' };
    const actor = await currentActor();
    if (actor?.superAdmin !== true) return { status: 'forbidden' };
    const proven = await stepUpProof(password);
    if (proven === null) return { status: 'password' };
    const outcome = await serverAccountAdmin().reissueOwnerLink({
      input,
      authorize: superAdminHolder(proven),
    });
    return outcome.status === 'issued'
      ? { status: 'created', url: ownerInviteUrl(outcome.token) }
      : outcome;
  } catch (err) {
    logAccountFailure(err, 'admin-reissue-owner-link');
    return { status: 'failed' };
  }
}
