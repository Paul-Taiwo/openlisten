import 'server-only';

import { ACCOUNT_WEB_NAMESPACE, createAccountAdmin } from '@openlisten/core';

import { serverDb } from './serverDb.ts';
import { serverLogger } from './serverLogger.ts';
import { serverRedis } from './serverRedis.ts';

let admin: ReturnType<typeof createAccountAdmin> | undefined;

export function serverAccountAdmin(): ReturnType<typeof createAccountAdmin> {
  admin ??= createAccountAdmin({
    db: serverDb(),
    redis: serverRedis(),
    now: () => new Date(),
    namespace: ACCOUNT_WEB_NAMESPACE,
    logger: serverLogger(),
  });
  return admin;
}
