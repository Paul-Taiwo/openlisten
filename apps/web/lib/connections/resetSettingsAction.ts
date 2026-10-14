'use server';

import { classifySettings, resetSettings } from '@openlisten/core';

import { confirmAdminPassword } from '../auth/confirmAdminPassword.ts';
import { requireSession } from '../auth/requireSession.ts';
import { passwordSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { ResetSettingsOutcome } from '../types.ts';

export async function resetSettingsAction(
  password: string,
): Promise<ResetSettingsOutcome> {
  await requireSession();
  const health = await classifySettings(serverDb(), process.env);
  if (health.status === 'no-key' || health.status === 'locked') return 'no-key';
  if (health.status !== 'damaged') return 'not-needed';
  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success || !(await confirmAdminPassword(parsed.data)))
    return 'password';
  return resetSettings(serverDb(), process.env, new Date(), health.revision);
}
