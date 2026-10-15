'use server';

import { logAccountFailure } from '../../lib/accounts/logAccountFailure.ts';
import { actionOrigin } from '../../lib/auth/actionOrigin.ts';
import { clientAddress } from '../../lib/auth/clientAddress.ts';
import { serverAccounts } from '../../lib/server/serverAccounts.ts';
import type { AccountActionState } from '../../lib/types.ts';

export async function createAccount(
  previous: AccountActionState,
  form: FormData,
): Promise<AccountActionState> {
  if (!(await actionOrigin()))
    return {
      error:
        'The account could not be created. Check your setup link and try again.',
      completed: false,
    };
  const created = await serverAccounts()
    .bootstrap({
      token: form.get('token'),
      email: form.get('email'),
      password: form.get('password'),
      address: await clientAddress(),
    })
    .catch((err: unknown) => {
      logAccountFailure(err, 'bootstrap');
      return false;
    });
  return created
    ? { error: null, completed: true }
    : {
        error:
          'The account could not be created. Check your setup link and try again.',
        completed: false,
      };
}
