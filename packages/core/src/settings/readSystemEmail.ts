import { eq } from 'drizzle-orm';

import { ADMIN_SECRETS_CONTEXT, SETTINGS_ROW_ID } from '../constants.ts';
import { decryptBound } from '../crypto/decryptBound.ts';
import { adminSettings } from '../db/schema.ts';
import { adminSettingsSchema, systemEmailSecretsSchema } from '../schemas.ts';
import type { Db, DbTransaction, SystemMailer } from '../types.ts';
import { parseJson } from './parseJson.ts';

export async function readSystemEmail(
  db: Db | DbTransaction,
  key: string | undefined,
): Promise<SystemMailer> {
  const [row] = await db
    .select()
    .from(adminSettings)
    .where(eq(adminSettings.id, SETTINGS_ROW_ID));
  if (row === undefined) return { status: 'unset' };
  const settings = adminSettingsSchema.safeParse(parseJson(row.value));
  if (!settings.success) return { status: 'unusable' };
  const { email } = settings.data;
  if (email === undefined) return { status: 'unset' };
  if (email.user === undefined)
    return { status: 'ok', ...email, password: undefined };
  if (row.secrets === null || key === undefined) return { status: 'unusable' };
  try {
    const secrets = systemEmailSecretsSchema.parse(
      parseJson(decryptBound(row.secrets, key, ADMIN_SECRETS_CONTEXT)),
    );
    return { status: 'ok', ...email, password: secrets.emailPassword };
  } catch {
    return { status: 'unusable' };
  }
}
