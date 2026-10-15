'use server';

import { cookies } from 'next/headers';

import { clientAddress } from '../../lib/auth/clientAddress.ts';
import { logAccountFailure } from '../../lib/accounts/logAccountFailure.ts';
import { actionOrigin } from '../../lib/auth/actionOrigin.ts';
import { SESSION_COOKIE } from '../../lib/constants.ts';
import { serverAccounts } from '../../lib/server/serverAccounts.ts';
import type { AccountActionState } from '../../lib/types.ts';

export async function resetPassword(
  previous: AccountActionState,
  form: FormData,
): Promise<AccountActionState> {
  if (!(await actionOrigin()))
    return {
      error:
        'The password could not be changed. Ask whoever runs this instance for a reset link.',
      completed: false,
    };
  const changed = await serverAccounts()
    .resetPassword({
      token: form.get('token'),
      password: form.get('password'),
      address: await clientAddress(),
    })
    .catch((err: unknown) => {
      logAccountFailure(err, 'password-reset');
      return null;
    });
  if (changed === null)
    return {
      error: 'The password could not be changed. Try again.',
      completed: false,
    };
  if (!changed)
    return {
      error: null,
      completed: false,
      unavailable: true,
    };
  (await cookies()).delete(SESSION_COOKIE);
  return { error: null, completed: true };
}
