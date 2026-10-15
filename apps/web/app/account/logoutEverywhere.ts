'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { logAccountFailure } from '../../lib/accounts/logAccountFailure.ts';
import { actionOrigin } from '../../lib/auth/actionOrigin.ts';
import { requireActor } from '../../lib/auth/requireActor.ts';
import { LOGIN_PATH, SESSION_COOKIE } from '../../lib/constants.ts';
import type { AccountActionState } from '../../lib/types.ts';
import { serverAccounts } from '../../lib/server/serverAccounts.ts';

export async function logoutEverywhere(): Promise<AccountActionState> {
  await requireActor();
  const refused = {
    error: 'Could not sign out of every browser. Try again.',
    completed: false,
  };
  if (!(await actionOrigin())) return refused;
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (
    token === undefined ||
    !(await serverAccounts()
      .logoutEverywhere(token)
      .catch((err: unknown) => {
        logAccountFailure(err, 'logout-everywhere');
        return false;
      }))
  )
    return refused;
  jar.delete(SESSION_COOKIE);
  redirect(LOGIN_PATH);
}
