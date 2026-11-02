'use server';

import { logAccountFailure } from '../../lib/accounts/logAccountFailure.ts';
import { actionOrigin } from '../../lib/auth/actionOrigin.ts';
import { clientAddress } from '../../lib/auth/clientAddress.ts';
import { SETUP_COPY } from '../../lib/constants.ts';
import { serverAccounts } from '../../lib/server/serverAccounts.ts';
import type { AccountActionState } from '../../lib/types.ts';

export async function createAccount(
  previous: AccountActionState,
  form: FormData,
): Promise<AccountActionState> {
  if (!(await actionOrigin()))
    return {
      error: SETUP_COPY.failed,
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
        error: SETUP_COPY.failed,
        completed: false,
      };
}
