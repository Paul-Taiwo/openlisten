import { sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

export function appended(column: PgColumn, value: string): SQL {
  return sql`${column} || ${JSON.stringify([value])}::jsonb`;
}
