import { NextResponse, type NextRequest } from 'next/server';

import { LOGIN_PATH, SESSION_COOKIE } from './lib/constants.ts';

export function proxy(request: NextRequest): NextResponse {
  return request.cookies.has(SESSION_COOKIE)
    ? NextResponse.next()
    : NextResponse.redirect(new URL(LOGIN_PATH, request.url));
}

export const config = {
  matcher: [
    '/((?!login(?:/|$)|bootstrap(?:/|$)|reset(?:/|$)|forgot(?:/|$)|recover(?:/|$)|invite(?:/|$)|_next/|favicon\\.ico$|icon\\.svg$).*)',
  ],
};
