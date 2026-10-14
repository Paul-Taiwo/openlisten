import 'server-only';

import { createDb, type Db } from '@openlisten/core';

import { serverConfig } from './serverConfig.ts';

let db: Db | undefined;

export function serverDb(): Db {
  db ??= createDb(serverConfig().DATABASE_URL);
  return db;
}
