import { eq } from 'drizzle-orm';

import { SETTINGS_ROW_ID } from '../constants.ts';
import { settings } from '../db/schema.ts';
import type { Db, DbTransaction, StoredSettings } from '../types.ts';
import { decodeSettings } from './decodeSettings.ts';

export async function readSettings(
  db: Db | DbTransaction,
  key: string | undefined,
): Promise<StoredSettings> {
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.id, SETTINGS_ROW_ID));
  if (row === undefined) return { status: 'none', revision: 0 };
  if (key === undefined)
    return { status: 'unreadable', revision: row.revision };
  const values = decodeSettings(row.value, key);
  if (values === null) return { status: 'unreadable', revision: row.revision };
  return { status: 'ok', values, revision: row.revision };
}
