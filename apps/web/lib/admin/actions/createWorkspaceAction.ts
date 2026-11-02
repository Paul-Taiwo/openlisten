'use server';

import { logAccountFailure } from '../../accounts/logAccountFailure.ts';
import { actionOrigin } from '../../auth/actionOrigin.ts';
import { currentActor } from '../../auth/currentActor.ts';
import { stepUpProof } from '../../auth/stepUpProof.ts';
import { superAdminHolder } from '../../auth/superAdminHolder.ts';
import { serverAccountAdmin } from '../../server/serverAccountAdmin.ts';
import { selectWorkspace } from '../../workspaces/selectWorkspace.ts';
import type { OwnerLinkResult } from '../../types.ts';

export async function createWorkspaceAction(
  input: unknown,
  password: unknown,
): Promise<OwnerLinkResult> {
  try {
    if (!(await actionOrigin())) return { status: 'failed' };
    const actor = await currentActor();
    if (actor?.superAdmin !== true) return { status: 'forbidden' };
    const proven = await stepUpProof(password);
    if (proven === null) return { status: 'password' };
    const outcome = await serverAccountAdmin().createWorkspace({
      input,
      authorize: superAdminHolder(proven),
    });
    if (outcome.status !== 'joined') return outcome;
    await selectWorkspace(outcome.workspaceId);
    return { status: 'joined' };
  } catch (err) {
    logAccountFailure(err, 'admin-create-workspace');
    return { status: 'failed' };
  }
}
