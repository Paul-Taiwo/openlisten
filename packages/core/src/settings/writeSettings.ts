import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { workspaceSettings } from '../db/schema.ts';
import type {
  Db,
  EnvSource,
  SettingsChange,
  SettingsWriteOutcome,
  SettingsWriteSteps,
} from '../types.ts';
import { lockSettings } from './lockSettings.ts';
import { planSettingsChange } from './planSettingsChange.ts';
import { sealSettings } from './sealSettings.ts';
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
    const plan = await planSettingsChange(
      tx,
      env,
      key,
      workspaceId,
      change,
      true,
    );
    if (plan.status === 'unreadable') return 'unreadable';
    if (plan.revision !== change.revision) return 'conflict';
    const requested =
      Object.keys(change.set).length > 0 || change.clear.length > 0;
    if (requested && !(await steps.authorize(tx))) return 'failed';
    if (plan.status !== 'ok') return plan.status;
    const { revision, split, resolved, transition } = plan;
    if (steps.approve !== undefined && !(await steps.approve(tx, transition)))
      return 'password';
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
    if (transition.changed.length === 0) return 'ok';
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
