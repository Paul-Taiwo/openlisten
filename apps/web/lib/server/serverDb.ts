import 'server-only';

import { createDb, type Db } from '@openlisten/core';

import { serverConfig } from './serverConfig.ts';

export function serverDb(): Db {
  globalThis.openlistenClients ??= {};
  globalThis.openlistenClients.db ??= createDb(serverConfig().DATABASE_URL);
  return globalThis.openlistenClients.db;
}
