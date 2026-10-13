import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import * as schema from './schema.ts';

export function createDb(databaseUrl: string) {
  const client = postgres(databaseUrl);
  return drizzle({ client, schema, casing: 'snake_case' });
}

export type Db = ReturnType<typeof createDb>;
