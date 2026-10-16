import { eq } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { operatorProblems } from '../config/operatorProblems.ts';
import { resolveConfig } from '../config/resolveConfig.ts';
import { SETTINGS_KEYS } from '../constants.ts';
import { workspaceSettings } from '../db/schema.ts';
import { workspaceOptionsSchema } from '../schemas.ts';
import type {
  Db,
  EnvSource,
  SettingsChange,
  SettingsValues,
  SettingsWriteOutcome,
  SettingsWriteSteps,
} from '../types.ts';
import { invalidSettings } from './invalidSettings.ts';
import { lockSettings } from './lockSettings.ts';
import { openSecrets } from './openSecrets.ts';
import { readOperatorSettings } from './readOperatorSettings.ts';
import { sealSettings } from './sealSettings.ts';
import { splitSettings } from './splitSettings.ts';
import { stopXSources } from './stopXSources.ts';

export async function writeSettings(
  db: Db,
  env: EnvSource,
  workspaceId: string,
  change: SettingsChange,
  now: Date,
  steps: SettingsWriteSteps,
): Promise<SettingsWriteOutcome> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return 'no-key';
  return db.transaction(async (tx) => {
    await lockSettings(tx, workspaceId);
    const operator = await readOperatorSettings(tx);
    if (operator.status === 'pending') return 'import-required';
    if (
      operator.status === 'invalid' ||
      operatorProblems(operator.settings).length > 0
    )
      return 'unreadable';
    const [row] = await tx
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, workspaceId))
      .for('update');
    const revision = row?.revision ?? 0;
    if (revision !== change.revision) return 'conflict';
    const secrets =
      row === undefined
        ? {}
        : row.legacyContext === null
          ? openSecrets(row.value, key, workspaceId)
          : null;
    const options = workspaceOptionsSchema.safeParse(
      row === undefined ? {} : row.options,
    );
    if (secrets === null || !options.success) return 'unreadable';
    const current: SettingsValues = { ...options.data, ...secrets };
    const requested =
      Object.keys(change.set).length > 0 || change.clear.length > 0;
    if (requested && !(await steps.authorize(tx))) return 'password';
    const merged: SettingsValues = Object.fromEntries(
      Object.entries({ ...current, ...change.set }).filter(
        ([name]) => !change.clear.some((cleared) => cleared === name),
      ),
    );
    if (invalidSettings(merged).length > 0) return 'invalid';
    const split = splitSettings(merged);
    if (split === null) return 'invalid';
    const resolved = resolveConfig(
      env,
      operator.settings,
      split.options,
      split.secrets,
    );
    if (resolved.status === 'invalid') return 'invalid';
    const changedKeys = SETTINGS_KEYS.filter(
      (name) => current[name] !== merged[name],
    );
    if (resolved.exceeded.some((name) => changedKeys.some((k) => k === name)))
      return 'limit';
    if (steps.approve !== undefined) {
      const previous = splitSettings(current);
      const before =
        previous === null
          ? null
          : resolveConfig(
              env,
              operator.settings,
              previous.options,
              previous.secrets,
            );
      if (
        !(await steps.approve(tx, {
          before: before?.status === 'ok' ? before.config : null,
          after: resolved.config,
        }))
      )
        return 'password';
    }
    if (
      steps.apply !== undefined &&
      !(await steps.apply(tx, resolved.config, resolved.limits))
    )
      return 'failed';
    if (
      change.clear.includes('X_BEARER_TOKEN') ||
      resolved.config.X_BEARER_TOKEN === undefined
    )
      await stopXSources(tx, workspaceId);
    if (changedKeys.length === 0) return 'ok';
    const value = sealSettings(split.secrets, key, workspaceId);
    await tx
      .insert(workspaceSettings)
      .values({
        workspaceId,
        value,
        options: split.options,
        revision: revision + 1,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: workspaceSettings.workspaceId,
        set: {
          value,
          options: split.options,
          revision: revision + 1,
          updatedAt: now,
        },
      });
    return 'ok';
  });
}
