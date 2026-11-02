'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { actionOrigin } from '../../lib/auth/actionOrigin.ts';
import { serverAccounts } from '../../lib/server/serverAccounts.ts';
import { LOGIN_PATH, SESSION_COOKIE } from '../../lib/constants.ts';

export async function logout(): Promise<void> {
  if (!(await actionOrigin())) throw new Error('Request origin was refused');
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token !== undefined) await serverAccounts().logout(token);
  jar.delete(SESSION_COOKIE);
  redirect(LOGIN_PATH);
}
