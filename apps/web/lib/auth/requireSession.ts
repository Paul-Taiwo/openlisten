import 'server-only';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { LOGIN_PATH, SESSION_COOKIE } from '../constants.ts';
import { authSettings } from './authSettings.ts';
import { sessionValid } from './sessionValid.ts';

export async function requireSession(): Promise<void> {
  const cookie = (await cookies()).get(SESSION_COOKIE);
  const settings = authSettings();
  if (
    !settings.success ||
    !(await sessionValid(cookie, settings.data.SESSION_SECRET))
  ) {
    redirect(LOGIN_PATH);
  }
}
