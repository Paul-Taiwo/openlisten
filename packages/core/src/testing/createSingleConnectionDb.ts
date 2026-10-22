import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import * as schema from '../db/schema.ts';

export function createSingleConnectionDb(databaseUrl: string) {
  const client = postgres(databaseUrl, { max: 1 });
  return drizzle({ client, schema, casing: 'snake_case' });
}
