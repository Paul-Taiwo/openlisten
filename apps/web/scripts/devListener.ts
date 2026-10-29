import { DEV_LOOPBACK_HOSTS } from '../lib/constants.ts';
import type { DevListener } from '../lib/types.ts';

export function devListener(appUrl: string): DevListener {
  const url = new URL(appUrl);
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  if (
    url.protocol !== 'http:' ||
    !DEV_LOOPBACK_HOSTS.some((loopback) => loopback === host) ||
    url.username !== '' ||
    url.password !== '' ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== ''
  )
    return {
      status: 'refused',
      reason:
        'Local dev needs APP_URL like http://localhost:3000: plain http, a loopback host, a port and no path',
    };
  if (url.port === '')
    return {
      status: 'refused',
      reason: 'Local dev needs a port in APP_URL, like http://localhost:3000',
    };
  return { status: 'ok', host, port: url.port };
}
