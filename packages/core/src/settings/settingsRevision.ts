import { eq } from 'drizzle-orm';

import { SETTINGS_ROW_ID } from '../constants.ts';
import { settings } from '../db/schema.ts';
import type { Db, DbTransaction } from '../types.ts';

export async function settingsRevision(
  db: Db | DbTransaction,
): Promise<number> {
  const [row] = await db
    .select({ revision: settings.revision })
    .from(settings)
    .where(eq(settings.id, SETTINGS_ROW_ID));
  return row?.revision ?? 0;
}
