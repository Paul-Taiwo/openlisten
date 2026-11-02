'use server';

import { logAccountFailure } from '../../lib/accounts/logAccountFailure.ts';
import { actionOrigin } from '../../lib/auth/actionOrigin.ts';
import { clientAddress } from '../../lib/auth/clientAddress.ts';
import { FORGOT_COPY } from '../../lib/constants.ts';
import { serverAccounts } from '../../lib/server/serverAccounts.ts';
import type { AccountActionState } from '../../lib/types.ts';

export async function requestReset(
  previous: AccountActionState,
  form: FormData,
): Promise<AccountActionState> {
  try {
    if (!(await actionOrigin()))
      return { error: FORGOT_COPY.failed, completed: false };
    await serverAccounts().requestReset({
      email: form.get('email'),
      address: await clientAddress(),
    });
    return { error: null, completed: true };
  } catch (err) {
    logAccountFailure(err, 'password-reset-request');
    return { error: FORGOT_COPY.failed, completed: false };
  }
}
