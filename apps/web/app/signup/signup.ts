'use server';

import { logAccountFailure } from '../../lib/accounts/logAccountFailure.ts';
import { actionOrigin } from '../../lib/auth/actionOrigin.ts';
import { clientAddress } from '../../lib/auth/clientAddress.ts';
import { SIGNUP_FORM_COPY } from '../../lib/constants.ts';
import { serverAccounts } from '../../lib/server/serverAccounts.ts';
import type { SignupState } from '../../lib/types.ts';

export async function signup(
  previous: SignupState,
  form: FormData,
): Promise<SignupState> {
  if (!(await actionOrigin()))
    return { error: SIGNUP_FORM_COPY.problems.failed, sent: false };
  const outcome = await serverAccounts()
    .signup({
      email: form.get('email'),
      accepted: form.get('accepted') === 'on',
      address: await clientAddress(),
    })
    .catch((err: unknown) => {
      logAccountFailure(err, 'signup');
      return 'failed' as const;
    });
  return outcome === 'sent'
    ? { error: null, sent: true }
    : { error: SIGNUP_FORM_COPY.problems[outcome], sent: false };
}
