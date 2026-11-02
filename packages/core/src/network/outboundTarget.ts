import { HTTP_PORT, HTTPS_PORT } from '../constants.ts';
import type { OutboundTarget } from '../types.ts';

export function outboundTarget(
  protocol: string,
  host: string,
  port: string,
  address: string,
): OutboundTarget {
  const scheme = protocol === 'https:' ? 'https' : 'http';
  return {
    scheme,
    host: host.toLowerCase(),
    port:
      port === ''
        ? scheme === 'https'
          ? HTTPS_PORT
          : HTTP_PORT
        : Number(port),
    address,
  };
}
