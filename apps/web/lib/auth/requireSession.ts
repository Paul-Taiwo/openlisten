import 'server-only';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { LOGIN_PATH, SESSION_COOKIE } from '../constants.ts';
import { authSettings } from './authSettings.ts';
import { sessionPayload } from './sessionPayload.ts';
import { sessionVersion } from './sessionVersion.ts';

export async function requireSession(): Promise<void> {
  const cookie = (await cookies()).get(SESSION_COOKIE);
  const settings = authSettings();
  if (!settings.success) {
    redirect(LOGIN_PATH);
    return;
  }
  const session = await sessionPayload(cookie, settings.data.SESSION_SECRET);
  if (session === null) {
    redirect(LOGIN_PATH);
    return;
  }
  if (session.ver !== (await sessionVersion())) redirect(LOGIN_PATH);
}
