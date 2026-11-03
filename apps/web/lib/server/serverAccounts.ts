import 'server-only';

import { createAccounts, ACCOUNT_WEB_NAMESPACE } from '@openlisten/core';

import { serverConfig } from './serverConfig.ts';
import { serverDb } from './serverDb.ts';
import { serverLogger } from './serverLogger.ts';
import { serverRedis } from './serverRedis.ts';

let accounts: ReturnType<typeof createAccounts> | undefined;

export function serverAccounts(): ReturnType<typeof createAccounts> {
  accounts ??= createAccounts({
    db: serverDb(),
    redis: serverRedis(),
    now: () => new Date(),
    namespace: ACCOUNT_WEB_NAMESPACE,
    logger: serverLogger(),
    key: serverConfig().ENCRYPTION_KEY,
  });
  return accounts;
}
