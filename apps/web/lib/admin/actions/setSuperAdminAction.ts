'use server';

import { logAccountFailure } from '../../accounts/logAccountFailure.ts';
import { actionOrigin } from '../../auth/actionOrigin.ts';
import { currentActor } from '../../auth/currentActor.ts';
import { stepUpProof } from '../../auth/stepUpProof.ts';
import { superAdminHolder } from '../../auth/superAdminHolder.ts';
import { superAdminChangeSchema } from '../../schemas.ts';
import { serverAccountAdmin } from '../../server/serverAccountAdmin.ts';
import type { SuperAdminResult } from '../../types.ts';

export async function setSuperAdminAction(
  change: unknown,
  password: unknown,
): Promise<SuperAdminResult> {
  try {
    if (!(await actionOrigin())) return 'failed';
    const actor = await currentActor();
    if (actor?.superAdmin !== true) return 'forbidden';
    const parsed = superAdminChangeSchema.safeParse(change);
    if (!parsed.success) return 'invalid';
    const proven = await stepUpProof(password);
    if (proven === null) return 'password';
    return await serverAccountAdmin().setSuperAdmin({
      targetId: parsed.data.targetId,
      superAdmin: parsed.data.superAdmin,
      authorize: superAdminHolder(proven),
    });
  } catch (err) {
    logAccountFailure(err, 'admin-super-admin');
    return 'failed';
  }
}
