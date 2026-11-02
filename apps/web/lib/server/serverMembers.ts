import 'server-only';

import { ACCOUNT_WEB_NAMESPACE, createMembers } from '@openlisten/core';
import { serverDb } from './serverDb.ts';
import { serverRedis } from './serverRedis.ts';

let members: ReturnType<typeof createMembers> | undefined;

export function serverMembers() {
  members ??= createMembers({
    db: serverDb(),
    redis: serverRedis(),
    now: () => new Date(),
    namespace: ACCOUNT_WEB_NAMESPACE,
  });
  return members;
}
