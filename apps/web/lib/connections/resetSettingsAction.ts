'use server';

import { classifySettings, resetSettings } from '@openlisten/core';

import { confirmAccountPassword } from '../auth/confirmAccountPassword.ts';
import { actionScope } from '../auth/actionScope.ts';
import { recheckScope } from '../auth/recheckScope.ts';
import { passwordSchema } from '../schemas.ts';
import { settingsDb } from '../server/settingsDb.ts';
import type { ResetSettingsOutcome } from '../types.ts';

export async function resetSettingsAction(
  projectId: string,
  password: string,
): Promise<ResetSettingsOutcome> {
  const context = await actionScope(['manage-settings'], { projectId });
  if (context === null) return 'not-needed';
  const { db, workspaceId, state } = await settingsDb(context);
  if (state === 'locked') return 'no-key';
  const health = await classifySettings(db, process.env, workspaceId);
  const damaged =
    state === 'settings-unreadable' ||
    (state === 'ready' && health.status === 'damaged');
  if (!damaged) return 'not-needed';
  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success || !(await confirmAccountPassword(parsed.data)))
    return 'password';
  const outcome = await resetSettings(
    db,
    process.env,
    workspaceId,
    new Date(),
    health.revision,
    (tx) => recheckScope(tx, context),
  );
  return outcome === 'forbidden' ? 'not-needed' : outcome;
}
