import { LOOPBACK_HOSTS } from '../constants.ts';

export function accountLinkUrl(
  appUrl: string,
  path: string,
  token: string,
): string {
  const url = new URL(path, appUrl);
  const local =
    url.protocol === 'http:' &&
    url.port !== '' &&
    LOOPBACK_HOSTS.some((host) => host === url.hostname);
  if (
    (url.protocol !== 'https:' && !local) ||
    url.username !== '' ||
    url.password !== ''
  )
    throw new Error('APP_URL must be https, or http on localhost with a port');
  url.hash = new URLSearchParams({ token }).toString();
  return url.toString();
}
