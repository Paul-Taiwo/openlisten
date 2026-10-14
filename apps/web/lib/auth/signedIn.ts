import 'server-only';

import { cookies } from 'next/headers';

import { SESSION_COOKIE } from '../constants.ts';
import { authSettings } from './authSettings.ts';
import { sessionPayload } from './sessionPayload.ts';
import { sessionVersion } from './sessionVersion.ts';

export async function signedIn(): Promise<boolean> {
  const settings = authSettings();
  if (!settings.success) return false;
  const session = await sessionPayload(
    (await cookies()).get(SESSION_COOKIE),
    settings.data.SESSION_SECRET,
  );
  if (session === null) return false;
  return session.ver === (await sessionVersion());
}
