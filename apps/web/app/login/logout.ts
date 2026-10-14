'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { LOGIN_PATH, SESSION_COOKIE } from '../../lib/constants.ts';

export async function logout(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect(LOGIN_PATH);
}
