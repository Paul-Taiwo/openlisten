import 'server-only';

import { ACCOUNT_WEB_NAMESPACE, createMembers } from '@openlisten/core';
import { serverConfig } from './serverConfig.ts';
import { serverDb } from './serverDb.ts';
import { serverRedis } from './serverRedis.ts';

let members: ReturnType<typeof createMembers> | undefined;

export function serverMembers() {
  members ??= createMembers({
    db: serverDb(),
    redis: serverRedis(),
    now: () => new Date(),
    namespace: ACCOUNT_WEB_NAMESPACE,
    key: serverConfig().ENCRYPTION_KEY,
  });
  return members;
}
