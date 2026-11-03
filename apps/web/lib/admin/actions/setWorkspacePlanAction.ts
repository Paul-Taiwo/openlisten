'use server';

import { logAccountFailure } from '../../accounts/logAccountFailure.ts';
import { actionOrigin } from '../../auth/actionOrigin.ts';
import { currentActor } from '../../auth/currentActor.ts';
import { stepUpProof } from '../../auth/stepUpProof.ts';
import { superAdminHolder } from '../../auth/superAdminHolder.ts';
import { serverAccountAdmin } from '../../server/serverAccountAdmin.ts';
import type { WorkspacePlanResult } from '../../types.ts';

export async function setWorkspacePlanAction(
  input: unknown,
  password: unknown,
): Promise<WorkspacePlanResult> {
  try {
    if (!(await actionOrigin())) return { status: 'failed' };
    const actor = await currentActor();
    if (actor?.superAdmin !== true) return { status: 'forbidden' };
    const proven = await stepUpProof(password);
    if (proven === null) return { status: 'password' };
    return await serverAccountAdmin().setWorkspacePlan({
      input,
      authorize: superAdminHolder(proven),
    });
  } catch (err) {
    logAccountFailure(err, 'admin-set-workspace-plan');
    return { status: 'failed' };
  }
}
