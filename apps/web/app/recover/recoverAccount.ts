'use server';

import { logAccountFailure } from '../../lib/accounts/logAccountFailure.ts';
import { actionOrigin } from '../../lib/auth/actionOrigin.ts';
import { clientAddress } from '../../lib/auth/clientAddress.ts';
import { RECOVER_COPY } from '../../lib/constants.ts';
import { serverAccounts } from '../../lib/server/serverAccounts.ts';
import type { AccountActionState } from '../../lib/types.ts';

export async function recoverAccount(
  previous: AccountActionState,
  form: FormData,
): Promise<AccountActionState> {
  try {
    if (!(await actionOrigin()))
      return { error: RECOVER_COPY.failed, completed: false };
    const recovered = await serverAccounts().recover({
      token: form.get('token'),
      email: form.get('email'),
      password: form.get('password'),
      address: await clientAddress(),
    });
    return recovered
      ? { error: null, completed: true }
      : { error: RECOVER_COPY.failed, completed: false };
  } catch (err) {
    logAccountFailure(err, 'recover');
    return { error: RECOVER_COPY.unavailable, completed: false };
  }
}
