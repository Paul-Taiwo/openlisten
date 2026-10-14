import { NextResponse, type NextRequest } from 'next/server';

import { authSettings } from './lib/auth/authSettings.ts';
import { sessionPayload } from './lib/auth/sessionPayload.ts';
import { LOGIN_PATH, SESSION_COOKIE } from './lib/constants.ts';

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const settings = authSettings();
  const signedIn =
    settings.success &&
    (await sessionPayload(
      request.cookies.get(SESSION_COOKIE),
      settings.data.SESSION_SECRET,
    )) !== null;
  return signedIn
    ? NextResponse.next()
    : NextResponse.redirect(new URL(LOGIN_PATH, request.url));
}

export const config = {
  matcher: ['/((?!login(?:/|$)|_next/|favicon\\.ico$).*)'],
};
