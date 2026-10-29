'use server';

import { cookies } from 'next/headers';
import type { InvitationInspection } from '@openlisten/core';

import { actionOrigin } from '../auth/actionOrigin.ts';
import { clientAddress } from '../auth/clientAddress.ts';
import { logAccountFailure } from '../accounts/logAccountFailure.ts';
import { SESSION_COOKIE } from '../constants.ts';
import { serverMembers } from '../server/serverMembers.ts';

export async function inspectInvitationAction(
  token: string,
): Promise<InvitationInspection | { status: 'failed' }> {
  if (!(await actionOrigin())) return { status: 'invalid' };
  try {
    return await serverMembers().inspect(
      token,
      (await cookies()).get(SESSION_COOKIE)?.value ?? null,
      await clientAddress(),
    );
  } catch (err) {
    logAccountFailure(err, 'invitation.inspect');
    return { status: 'failed' };
  }
}
