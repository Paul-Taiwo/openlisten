import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { SETTINGS_ROW_ID } from '../constants.ts';
import {
  instanceSettings,
  workspaceSettings,
  workspaces,
} from '../db/schema.ts';
import { operatorSettingsSchema } from '../schemas.ts';
import { sealSettings } from '../settings/sealSettings.ts';
import type { Db, EnvSource } from '../types.ts';
import { testEnv } from './testEnv.ts';

export async function initializeSettings(
  db: Db,
  env: EnvSource = testEnv(),
  values: Record<string, string> = {},
): Promise<void> {
  const now = new Date();
  await db
    .insert(instanceSettings)
    .values({
      id: SETTINGS_ROW_ID,
      value: JSON.stringify(operatorSettingsSchema.parse({ values })),
      revision: 1,
      updatedAt: now,
    })
    .onConflictDoNothing();

  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return;

  for (const { id } of await db.select({ id: workspaces.id }).from(workspaces))
    await db
      .insert(workspaceSettings)
      .values({
        workspaceId: id,
        value: sealSettings({}, key, id),
        options: {},
        revision: 1,
        updatedAt: now,
      })
      .onConflictDoNothing();
}
