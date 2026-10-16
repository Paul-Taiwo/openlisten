import { randomUUID } from 'node:crypto';

import postgres from 'postgres';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import type { TestDatabase } from '../types.ts';

export async function createTestDatabase(): Promise<TestDatabase> {
  const { DATABASE_URL } = loadBootstrapConfig();
  const name = `openlisten_test_${randomUUID().replaceAll('-', '')}`;
  const admin = postgres(DATABASE_URL, { max: 1 });
  await admin.unsafe(`create database ${name}`);
  const url = new URL(DATABASE_URL);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    drop: async () => {
      await admin.unsafe(`drop database ${name} with (force)`);
      await admin.end();
    },
  };
}
