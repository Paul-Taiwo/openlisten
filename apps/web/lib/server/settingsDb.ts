import 'server-only';

import { upgradeSettings, type Db } from '@openlisten/core';

import { serverDb } from './serverDb.ts';
import { serverLogger } from './serverLogger.ts';

export async function settingsDb(): Promise<Db> {
  const db = serverDb();
  globalThis.openlistenClients ??= {};
  const clients = globalThis.openlistenClients;
  clients.settingsUpgrade ??= upgradeSettings(db, process.env).then(
    (outcome) => {
      serverLogger().info({ outcome }, 'Stored settings checked');
    },
    (error: unknown) => {
      clients.settingsUpgrade = undefined;
      throw error;
    },
  );
  await clients.settingsUpgrade;
  return db;
}
