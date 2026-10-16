'use server';

import { classifySettings, resetSettings } from '@openlisten/core';

import { actionScope } from '../auth/actionScope.ts';
import { stepUpGate } from '../auth/stepUpGate.ts';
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
  const gate = await stepUpGate(context, password);
  if (!gate.proven) return 'password';
  const outcome = await resetSettings(
    db,
    process.env,
    workspaceId,
    new Date(),
    health.revision,
    (tx) => gate.holds(tx, ['manage-settings']),
  );
  return outcome === 'forbidden' ? 'password' : outcome;
}
