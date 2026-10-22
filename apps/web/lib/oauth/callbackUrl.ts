import type { OAuthProvider } from '@openlisten/core';

import { OAUTH_CALLBACK_PATHS } from '../constants.ts';

export function callbackUrl(
  provider: OAuthProvider,
  appUrl: string,
): string | null {
  const base = new URL(appUrl);
  if (
    base.username !== '' ||
    base.password !== '' ||
    base.search !== '' ||
    base.hash !== '' ||
    base.pathname !== '/'
  )
    return null;
  const url = new URL(OAUTH_CALLBACK_PATHS[provider], base.origin).toString();
  if (base.protocol === 'https:') return url;
  return provider === 'linear' &&
    base.protocol === 'http:' &&
    base.hostname === 'localhost' &&
    base.port !== ''
    ? url
    : null;
}
