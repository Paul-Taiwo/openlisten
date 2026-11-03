'use server';

import type { VerifyEmailOutcome } from '@openlisten/core';

import { logAccountFailure } from '../../lib/accounts/logAccountFailure.ts';
import { actionOrigin } from '../../lib/auth/actionOrigin.ts';
import { clientAddress } from '../../lib/auth/clientAddress.ts';
import { serverAccounts } from '../../lib/server/serverAccounts.ts';

export async function verifyEmail(
  token: string,
  password: unknown,
): Promise<VerifyEmailOutcome | 'failed'> {
  if (!(await actionOrigin())) return 'failed';
  return serverAccounts()
    .verifyEmail({ token, password, address: await clientAddress() })
    .catch((err: unknown) => {
      logAccountFailure(err, 'verify-email');
      return 'failed' as const;
    });
}
