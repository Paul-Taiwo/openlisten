'use server';

import { ACCOUNT_SESSION_MS, MS_PER_SECOND } from '@openlisten/core';
import { logAccountFailure } from '../../lib/accounts/logAccountFailure.ts';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { actionOrigin } from '../../lib/auth/actionOrigin.ts';
import { clientAddress } from '../../lib/auth/clientAddress.ts';
import { serverAccounts } from '../../lib/server/serverAccounts.ts';
import {
  HOME_PATH,
  HTTPS_PROTOCOL,
  SESSION_COOKIE,
} from '../../lib/constants.ts';
import { serverConfig } from '../../lib/server/serverConfig.ts';
import type { LoginState } from '../../lib/types.ts';

export async function login(
  previous: LoginState,
  form: FormData,
): Promise<LoginState> {
  if (!(await actionOrigin()))
    return {
      error: 'Sign-in failed. Check your email and password, then try again.',
    };
  const account = serverAccounts();
  const result = await account
    .login({
      email: form.get('email'),
      password: form.get('password'),
      address: await clientAddress(),
    })
    .catch((err: unknown) => {
      logAccountFailure(err, 'login');
      return undefined;
    });
  if (result === undefined)
    return { error: 'Sign-in is unavailable. Try again.' };
  if (result === null)
    return {
      error: 'Sign-in failed. Check your email and password, then try again.',
    };
  const jar = await cookies();
  const old = jar.get(SESSION_COOKIE)?.value;
  if (old !== undefined) await account.logout(old);
  jar.set(SESSION_COOKIE, result.token, {
    httpOnly: true,
    secure: new URL(serverConfig().APP_URL).protocol === HTTPS_PROTOCOL,
    sameSite: 'lax',
    path: HOME_PATH,
    maxAge: ACCOUNT_SESSION_MS / MS_PER_SECOND,
    expires: result.expiresAt,
  });
  redirect(HOME_PATH);
}
