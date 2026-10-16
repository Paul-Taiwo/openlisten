import { asc, eq, sql } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { operatorProblems } from '../config/operatorProblems.ts';
import { resolveConfig } from '../config/resolveConfig.ts';
import {
  DEFAULT_WORKSPACE_ID,
  INSTANCE_SETTINGS_LOCK_KEY,
  LEGACY_SETTINGS_PROVENANCE,
  OPERATOR_CONFIG_KEYS,
  PRICE_CONFIG_KEYS,
  SETTINGS_ROW_ID,
  WORKSPACE_CONFIG_KEYS,
} from '../constants.ts';
import {
  instanceSettings,
  workspaceSettings,
  workspaces,
} from '../db/schema.ts';
import {
  configSchema,
  operatorSettingsSchema,
  settingsValuesSchema,
  workspaceOptionsSchema,
} from '../schemas.ts';
import type {
  Config,
  Db,
  EnvSource,
  ImportOptions,
  ImportOutcome,
  OperatorSettings,
  PlannedWorkspace,
  SettingsValues,
} from '../types.ts';
import { invalidSettings } from './invalidSettings.ts';
import { parseJson } from './parseJson.ts';
import { lockSettings } from './lockSettings.ts';
import { openLegacySettings } from './openLegacySettings.ts';
import { openSettings } from './openSettings.ts';
import { sealSettings } from './sealSettings.ts';
import { splitSettings } from './splitSettings.ts';

function meansUnset(key: keyof Config, value: string): boolean {
  const parsed = configSchema.shape[key].safeParse(value);
  return parsed.success && parsed.data === undefined;
}

function present(
  env: EnvSource,
  keys: readonly (keyof Config)[],
): Record<string, string> {
  return Object.fromEntries(
    keys.flatMap((key) => {
      const value = env[key];
      return value === undefined || (value === '' && meansUnset(key, value))
        ? []
        : [[key, value]];
    }),
  );
}

function storedValues(
  value: string,
  options: unknown,
  key: string,
  workspaceId: string,
): SettingsValues | null {
  const sealed = openSettings(value, key, workspaceId);
  const plain = workspaceOptionsSchema.safeParse(options);
  return sealed === null || !plain.success
    ? null
    : { ...plain.data, ...sealed };
}

export async function importSettings(
  db: Db,
  env: EnvSource,
  { dryRun, now, limits }: ImportOptions,
): Promise<ImportOutcome> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  return db.transaction(async (tx): Promise<ImportOutcome> => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${INSTANCE_SETTINGS_LOCK_KEY}, 0))`,
    );
    const [instance] = await tx
      .select()
      .from(instanceSettings)
      .where(eq(instanceSettings.id, SETTINGS_ROW_ID))
      .for('update');
    if (instance !== undefined && instance.envImportedAt !== null)
      return { status: 'already' };
    const existing = operatorSettingsSchema.safeParse(
      instance === undefined ? {} : parseJson(instance.value),
    );
    if (!existing.success)
      return {
        status: 'refused',
        reason: 'invalid',
        workspaceId: null,
        keys: [],
      };
    const operator = operatorSettingsSchema.safeParse({
      values: {
        ...present(env, [...OPERATOR_CONFIG_KEYS, ...PRICE_CONFIG_KEYS]),
        ...existing.data.values,
      },
      limits: { ...existing.data.limits, ...limits },
    });
    if (!operator.success)
      return {
        status: 'refused',
        reason: 'invalid',
        workspaceId: null,
        keys: [],
      };
    const settings: OperatorSettings = operator.data;
    const problems = operatorProblems(settings);
    if (problems.length > 0)
      return {
        status: 'refused',
        reason: 'invalid',
        workspaceId: null,
        keys: problems,
      };
    const ids = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .orderBy(asc(workspaces.id));
    const planned: PlannedWorkspace[] = [];
    for (const { id } of ids) {
      await lockSettings(tx, id);
      const [row] = await tx
        .select()
        .from(workspaceSettings)
        .where(eq(workspaceSettings.workspaceId, id))
        .for('update');
      if (row !== undefined && key === undefined)
        return {
          status: 'refused',
          reason: 'no-key',
          workspaceId: id,
          keys: [],
        };
      const stored =
        row === undefined || key === undefined
          ? {}
          : row.legacyContext === null
            ? storedValues(row.value, row.options, key, id)
            : row.legacyContext === LEGACY_SETTINGS_PROVENANCE
              ? openLegacySettings(row.value, key)
              : null;
      if (stored === null)
        return {
          status: 'refused',
          reason: 'unreadable',
          workspaceId: id,
          keys: [],
        };
      const merged: SettingsValues = {
        ...(id === DEFAULT_WORKSPACE_ID
          ? settingsValuesSchema.parse(present(env, WORKSPACE_CONFIG_KEYS))
          : {}),
        ...stored,
      };
      const damaged = invalidSettings(merged);
      const split = splitSettings(merged);
      if (damaged.length > 0 || split === null)
        return {
          status: 'refused',
          reason: 'invalid',
          workspaceId: id,
          keys: damaged,
        };
      const resolved = resolveConfig(
        env,
        settings,
        split.options,
        split.secrets,
      );
      if (resolved.status === 'invalid')
        return {
          status: 'refused',
          reason: 'invalid',
          workspaceId: id,
          keys: resolved.problems,
        };
      if (resolved.exceeded.length > 0)
        return {
          status: 'refused',
          reason: 'limits',
          workspaceId: id,
          keys: resolved.exceeded,
        };
      const keys = [
        ...Object.keys(split.secrets),
        ...Object.keys(split.options),
      ];
      if (keys.length > 0 && key === undefined)
        return { status: 'refused', reason: 'no-key', workspaceId: id, keys };
      planned.push({ id, ...split, revision: row?.revision ?? 0 });
    }
    const plan = {
      operator: Object.keys(settings.values),
      limits: Object.keys(settings.limits),
      workspaces: planned.map(({ id, secrets, options }) => ({
        id,
        secrets: Object.keys(secrets),
        options: Object.keys(options),
      })),
    };
    if (dryRun) return { status: 'planned', plan };
    for (const entry of planned) {
      if (key === undefined) continue;
      const value = sealSettings(entry.secrets, key, entry.id);
      await tx
        .insert(workspaceSettings)
        .values({
          workspaceId: entry.id,
          value,
          options: entry.options,
          revision: entry.revision + 1,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: workspaceSettings.workspaceId,
          set: {
            value,
            options: entry.options,
            revision: entry.revision + 1,
            updatedAt: now,
            legacyContext: null,
          },
        });
    }
    const value = JSON.stringify(settings);
    await tx
      .insert(instanceSettings)
      .values({
        id: SETTINGS_ROW_ID,
        value,
        revision: 1,
        updatedAt: now,
        envImportedAt: now,
      })
      .onConflictDoUpdate({
        target: instanceSettings.id,
        set: {
          value,
          revision: sql`${instanceSettings.revision} + 1`,
          updatedAt: now,
          envImportedAt: now,
        },
      });
    return { status: 'done', plan };
  });
}
