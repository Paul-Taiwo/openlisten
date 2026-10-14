'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { revokeSessions } from '../../lib/auth/revokeSessions.ts';
import { signedIn } from '../../lib/auth/signedIn.ts';
import { LOGIN_PATH, SESSION_COOKIE } from '../../lib/constants.ts';

export async function logout(): Promise<void> {
  if (await signedIn()) await revokeSessions();
  (await cookies()).delete(SESSION_COOKIE);
  redirect(LOGIN_PATH);
}
