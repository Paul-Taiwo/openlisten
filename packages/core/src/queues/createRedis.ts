import { isIP } from 'node:net';

import { Redis } from 'ioredis';

export function createRedis(redisUrl: string): Redis {
  const url = new URL(redisUrl);
  url.searchParams.delete('tls');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return new Redis(url.toString(), {
    maxRetriesPerRequest: null,
    ...(url.protocol === 'rediss:' && {
      tls: isIP(host) === 0 ? { servername: host } : {},
    }),
  });
}
