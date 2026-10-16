'use server';

import { cookies } from 'next/headers';
import type { InvitationAcceptance } from '@openlisten/core';

import { actionOrigin } from '../auth/actionOrigin.ts';
import { clientAddress } from '../auth/clientAddress.ts';
import { operatorHealthy } from '../auth/operatorHealthy.ts';
import { logAccountFailure } from '../accounts/logAccountFailure.ts';
import { SESSION_COOKIE } from '../constants.ts';
import { serverMembers } from '../server/serverMembers.ts';

export async function acceptInvitationAction(
  token: string,
  password: unknown,
): Promise<InvitationAcceptance | { status: 'failed' }> {
  if (!(await actionOrigin()) || !(await operatorHealthy()))
    return { status: 'invalid' };
  try {
    return await serverMembers().accept({
      token,
      password,
      session: (await cookies()).get(SESSION_COOKIE)?.value ?? null,
      address: await clientAddress(),
    });
  } catch (err) {
    logAccountFailure(err, 'invitation.accept');
    return { status: 'failed' };
  }
}
