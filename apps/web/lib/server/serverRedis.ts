import 'server-only';

import { createRedis } from '@openlisten/core';

import { serverConfig } from './serverConfig.ts';

let redis: ReturnType<typeof createRedis> | undefined;

export function serverRedis(): ReturnType<typeof createRedis> {
  redis ??= createRedis(serverConfig().REDIS_URL);
  return redis;
}
