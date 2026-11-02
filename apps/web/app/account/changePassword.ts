'use server';

import { cookies } from 'next/headers';

import { clientAddress } from '../../lib/auth/clientAddress.ts';
import { logAccountFailure } from '../../lib/accounts/logAccountFailure.ts';
import { actionOrigin } from '../../lib/auth/actionOrigin.ts';
import { requireActor } from '../../lib/auth/requireActor.ts';
import { SESSION_COOKIE } from '../../lib/constants.ts';
import { serverAccounts } from '../../lib/server/serverAccounts.ts';
import type { AccountActionState } from '../../lib/types.ts';

export async function changePassword(
  previous: AccountActionState,
  form: FormData,
): Promise<AccountActionState> {
  const refused = {
    error:
      'The password was not changed. Check your current password and try again.',
    completed: false,
  };
  if (!(await actionOrigin())) return refused;
  await requireActor();
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token === undefined) return refused;
  if (
    !(await serverAccounts()
      .changePassword(
        token,
        form.get('currentPassword'),
        form.get('password'),
        await clientAddress(),
      )
      .catch((err: unknown) => {
        logAccountFailure(err, 'password-change');
        return false;
      }))
  )
    return refused;
  jar.delete(SESSION_COOKIE);
  return { error: null, completed: true };
}
