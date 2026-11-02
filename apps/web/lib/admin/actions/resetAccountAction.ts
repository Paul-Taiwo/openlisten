'use server';

import { logAccountFailure } from '../../accounts/logAccountFailure.ts';
import { actionOrigin } from '../../auth/actionOrigin.ts';
import { currentActor } from '../../auth/currentActor.ts';
import { stepUpProof } from '../../auth/stepUpProof.ts';
import { superAdminHolder } from '../../auth/superAdminHolder.ts';
import { adminAccountTargetSchema } from '../../schemas.ts';
import { serverAccountAdmin } from '../../server/serverAccountAdmin.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import type { AdminResetResult } from '../../types.ts';

export async function resetAccountAction(
  target: unknown,
  password: unknown,
): Promise<AdminResetResult> {
  try {
    if (!(await actionOrigin())) return { status: 'failed' };
    const actor = await currentActor();
    if (actor?.superAdmin !== true) return { status: 'forbidden' };
    const targetId = adminAccountTargetSchema.safeParse(target);
    if (!targetId.success) return { status: 'missing' };
    const proven = await stepUpProof(password);
    if (proven === null) return { status: 'password' };
    const { ENCRYPTION_KEY: key, APP_URL: appUrl } = serverConfig();
    return await serverAccountAdmin().reset({
      targetId: targetId.data,
      key,
      appUrl,
      authorize: superAdminHolder(proven),
    });
  } catch (err) {
    logAccountFailure(err, 'admin-account-reset');
    return { status: 'failed' };
  }
}
