import { eq } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { SETTINGS_KEYS } from '../constants.ts';
import { workspaceSettings } from '../db/schema.ts';
import { configSchema } from '../schemas.ts';
import type {
  Db,
  SettingsChange,
  SettingsValues,
  SettingsWriteOutcome,
  SettingsWriteSteps,
} from '../types.ts';
import { invalidSettings } from './invalidSettings.ts';
import { lockSettings } from './lockSettings.ts';
import { openSettings } from './openSettings.ts';
import { sealSettings } from './sealSettings.ts';
import { stopXSources } from './stopXSources.ts';

export async function writeSettings(
  db: Db,
  env: NodeJS.ProcessEnv,
  workspaceId: string,
  change: SettingsChange,
  now: Date,
  steps: SettingsWriteSteps,
): Promise<SettingsWriteOutcome> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return 'no-key';
  return db.transaction(async (tx) => {
    await lockSettings(tx, workspaceId);
    const [row] = await tx
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, workspaceId))
      .for('update');
    const revision = row?.revision ?? 0;
    if (revision !== change.revision) return 'conflict';
    const current =
      row === undefined
        ? {}
        : row.legacyContext === null
          ? openSettings(row.value, key, workspaceId)
          : null;
    if (current === null) return 'unreadable';
    const requested =
      Object.keys(change.set).length > 0 || change.clear.length > 0;
    if (requested && !(await steps.authorize(tx))) return 'password';
    const merged: SettingsValues = Object.fromEntries(
      Object.entries({ ...current, ...change.set }).filter(
        ([name]) => !change.clear.some((cleared) => cleared === name),
      ),
    );
    if (invalidSettings(merged).length > 0) return 'invalid';
    const changed = SETTINGS_KEYS.some(
      (name) => current[name] !== merged[name],
    );
    const config = configSchema.safeParse({ ...env, ...merged });
    if (!config.success) return 'invalid';
    if (steps.apply !== undefined && !(await steps.apply(tx, config.data)))
      return 'failed';
    if (
      change.clear.includes('X_BEARER_TOKEN') ||
      config.data.X_BEARER_TOKEN === undefined
    )
      await stopXSources(tx, workspaceId);
    if (!changed) return 'ok';
    const value = sealSettings(merged, key, workspaceId);
    await tx
      .insert(workspaceSettings)
      .values({
        workspaceId,
        value,
        revision: revision + 1,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: workspaceSettings.workspaceId,
        set: { value, revision: revision + 1, updatedAt: now },
      });
    return 'ok';
  });
}
