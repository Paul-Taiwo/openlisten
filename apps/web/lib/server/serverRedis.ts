import 'server-only';

import { createRedis } from '@openlisten/core';

import { serverConfig } from './serverConfig.ts';

export function serverRedis(): ReturnType<typeof createRedis> {
  globalThis.openlistenClients ??= {};
  globalThis.openlistenClients.redis ??= createRedis(serverConfig().REDIS_URL);
  return globalThis.openlistenClients.redis;
}
