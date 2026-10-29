'use server';

import type { AdminUnlockOutcome } from '@openlisten/core';

import { logAccountFailure } from '../../accounts/logAccountFailure.ts';
import { actionOrigin } from '../../auth/actionOrigin.ts';
import { currentActor } from '../../auth/currentActor.ts';
import { stepUpProof } from '../../auth/stepUpProof.ts';
import { superAdminHolder } from '../../auth/superAdminHolder.ts';
import { adminAccountTargetSchema } from '../../schemas.ts';
import { serverAccountAdmin } from '../../server/serverAccountAdmin.ts';

export async function unlockAccountAction(
  target: unknown,
  password: unknown,
): Promise<AdminUnlockOutcome | 'forbidden'> {
  try {
    if (!(await actionOrigin())) return 'failed';
    const actor = await currentActor();
    if (actor?.superAdmin !== true) return 'forbidden';
    const targetId = adminAccountTargetSchema.safeParse(target);
    if (!targetId.success) return 'missing';
    const proven = await stepUpProof(password);
    if (proven === null) return 'password';
    return await serverAccountAdmin().unlock({
      targetId: targetId.data,
      authorize: superAdminHolder(proven),
    });
  } catch (err) {
    logAccountFailure(err, 'admin-account-unlock');
    return 'failed';
  }
}
