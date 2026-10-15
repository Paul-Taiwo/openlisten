'use server';

import { classifySettings, resetSettings } from '@openlisten/core';

import { confirmAdminPassword } from '../auth/confirmAdminPassword.ts';
import { requireSession } from '../auth/requireSession.ts';
import { passwordSchema } from '../schemas.ts';
import { settingsDb } from '../server/settingsDb.ts';
import type { ResetSettingsOutcome } from '../types.ts';

export async function resetSettingsAction(
  password: string,
): Promise<ResetSettingsOutcome> {
  await requireSession();
  const db = await settingsDb();
  const health = await classifySettings(db, process.env);
  if (health.status === 'no-key' || health.status === 'locked') return 'no-key';
  if (health.status !== 'damaged') return 'not-needed';
  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success || !(await confirmAdminPassword(parsed.data)))
    return 'password';
  return resetSettings(db, process.env, new Date(), health.revision);
}
