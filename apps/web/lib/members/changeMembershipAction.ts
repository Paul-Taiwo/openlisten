'use server';

import { memberCapability, memberChangeSchema } from '@openlisten/core';
import { cookies } from 'next/headers';

import { actionScope } from '../auth/actionScope.ts';
import { clientAddress } from '../auth/clientAddress.ts';
import { actionOrigin } from '../auth/actionOrigin.ts';
import { logAccountFailure } from '../accounts/logAccountFailure.ts';
import { SESSION_COOKIE } from '../constants.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { serverMembers } from '../server/serverMembers.ts';
import type { MembershipOutcome } from '../types.ts';

export async function changeMembershipAction(
  input: unknown,
): Promise<MembershipOutcome> {
  if (!(await actionOrigin())) return { status: 'forbidden' };
  const parsed = memberChangeSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' };
  const request = parsed.data;
  const capability = memberCapability(request.kind);
  if (
    (await actionScope([capability], { workspaceId: request.workspaceId })) ===
    null
  )
    return { status: 'forbidden' };
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token === undefined) return { status: 'forbidden' };
  try {
    const outcome = await serverMembers().change(token, {
      ...request,
      address: await clientAddress(),
    });
    if (outcome.status !== 'invited') return outcome;
    const url = new URL('/invite', serverConfig().APP_URL);
    url.hash = new URLSearchParams({ token: outcome.token }).toString();
    return {
      status: 'invited',
      url: url.toString(),
      expiresAt: outcome.expiresAt.toISOString(),
    };
  } catch (err) {
    logAccountFailure(err, 'membership.change');
    return { status: 'failed' };
  }
}
