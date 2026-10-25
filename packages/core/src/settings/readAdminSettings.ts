import { eq } from 'drizzle-orm';

import { SETTINGS_ROW_ID } from '../constants.ts';
import { adminSettings } from '../db/schema.ts';
import { adminSettingsSchema } from '../schemas.ts';
import type { Db, DbTransaction, AdminSettingsState } from '../types.ts';
import { parseJson } from './parseJson.ts';

export async function readAdminSettings(
  db: Db | DbTransaction,
): Promise<AdminSettingsState> {
  const [row] = await db
    .select()
    .from(adminSettings)
    .where(eq(adminSettings.id, SETTINGS_ROW_ID));
  if (row === undefined)
    return {
      status: 'ok',
      settings: adminSettingsSchema.parse({}),
      revision: 0,
      emailPasswordSaved: false,
    };

  const parsed = adminSettingsSchema.safeParse(parseJson(row.value));
  return parsed.success
    ? {
        status: 'ok',
        settings: parsed.data,
        revision: row.revision,
        emailPasswordSaved: row.secrets !== null,
      }
    : { status: 'invalid', revision: row.revision };
}
