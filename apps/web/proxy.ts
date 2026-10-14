import { NextResponse, type NextRequest } from 'next/server';

import { authSettings } from './lib/auth/authSettings.ts';
import { sessionValid } from './lib/auth/sessionValid.ts';
import { LOGIN_PATH, SESSION_COOKIE } from './lib/constants.ts';

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const settings = authSettings();
  const signedIn =
    settings.success &&
    (await sessionValid(
      request.cookies.get(SESSION_COOKIE),
      settings.data.SESSION_SECRET,
    ));
  return signedIn
    ? NextResponse.next()
    : NextResponse.redirect(new URL(LOGIN_PATH, request.url));
}

export const config = {
  matcher: ['/((?!login(?:/|$)|_next/|favicon\\.ico$).*)'],
};
