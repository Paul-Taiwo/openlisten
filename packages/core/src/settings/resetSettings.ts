import { eq, sql } from 'drizzle-orm';

import {
  WORKSPACE_SETTINGS_RESET,
  WORKSPACE_SETTINGS_TARGET,
} from '../constants.ts';
import { securityEvents, workspaceSettings } from '../db/schema.ts';
import type { Db, SettingsResetOutcome } from '../types.ts';
import { lockSettings } from './lockSettings.ts';
import { resetEligibility } from './resetEligibility.ts';
import { sealSettings } from './sealSettings.ts';
import { stopXSources } from './stopXSources.ts';

export async function resetSettings(
  db: Db,
  key: string,
  workspaceId: string,
  revision: number,
  now: Date,
): Promise<SettingsResetOutcome> {
  return db.transaction(async (tx) => {
    await lockSettings(tx, workspaceId);
    const current = await resetEligibility(tx, key, workspaceId);
    if (current.status !== 'eligible') return 'not-eligible';
    if (current.revision !== revision) return 'conflict';
    await tx
      .update(workspaceSettings)
      .set({
        value: sealSettings({}, key, workspaceId),
        options: {},
        revision: sql`${workspaceSettings.revision} + 1`,
        updatedAt: now,
        legacyContext: null,
      })
      .where(eq(workspaceSettings.workspaceId, workspaceId));
    await stopXSources(tx, workspaceId);
    await tx.insert(securityEvents).values({
      at: now,
      actorUserId: null,
      workspaceId,
      operation: WORKSPACE_SETTINGS_RESET,
      result: 'ok',
      targetType: WORKSPACE_SETTINGS_TARGET,
      targetId: workspaceId,
    });
    return 'ok';
  });
}
