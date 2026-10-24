import { eq } from 'drizzle-orm';

import { SETTINGS_ROW_ID } from '../constants.ts';
import { instanceSettings } from '../db/schema.ts';
import { operatorSettingsSchema } from '../schemas.ts';
import type { Db, DbTransaction, OperatorState } from '../types.ts';
import { parseJson } from './parseJson.ts';

export async function readOperatorSettings(
  db: Db | DbTransaction,
): Promise<OperatorState> {
  const [row] = await db
    .select()
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ROW_ID));
  if (row === undefined)
    return {
      status: 'ok',
      settings: operatorSettingsSchema.parse({}),
      revision: 0,
      emailPasswordSaved: false,
    };

  const parsed = operatorSettingsSchema.safeParse(parseJson(row.value));
  return parsed.success
    ? {
        status: 'ok',
        settings: parsed.data,
        revision: row.revision,
        emailPasswordSaved: row.secrets !== null,
      }
    : { status: 'invalid', revision: row.revision };
}
