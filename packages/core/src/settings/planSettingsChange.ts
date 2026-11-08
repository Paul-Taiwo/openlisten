import { eq } from 'drizzle-orm';

import { adminProblems } from '../config/adminProblems.ts';
import { resolveConfig } from '../config/resolveConfig.ts';
import { SETTINGS_KEYS, SMTP_SERVER_KEYS } from '../constants.ts';
import { workspaceSettings } from '../db/schema.ts';
import { workspaceOptionsSchema } from '../schemas.ts';
import type {
  Db,
  DbTransaction,
  EnvSource,
  SettingsChange,
  SettingsPlan,
  SettingsValues,
} from '../types.ts';
import { invalidSettings } from './invalidSettings.ts';
import { openSecrets } from './openSecrets.ts';
import { readAdminSettings } from './readAdminSettings.ts';
import { splitSettings } from './splitSettings.ts';
import { workspacePlan } from '../plans/workspacePlan.ts';

export async function planSettingsChange(
  connection: Db | DbTransaction,
  env: EnvSource,
  key: string,
  workspaceId: string,
  change: Pick<SettingsChange, 'set' | 'clear'>,
  lock: boolean,
): Promise<SettingsPlan> {
  const adminSettingsState = await readAdminSettings(connection);
  const plan = await workspacePlan(connection, workspaceId);
  if (
    adminSettingsState.status === 'invalid' ||
    adminProblems(adminSettingsState.settings).length > 0
  )
    return { status: 'unreadable' };
  const query = connection
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId));
  const [row] = lock ? await query.for('update') : await query;
  const revision = row?.revision ?? 0;
  const secrets =
    row === undefined
      ? {}
      : row.legacyContext === null
        ? openSecrets(row.value, key, workspaceId)
        : null;
  const options = workspaceOptionsSchema.safeParse(
    row === undefined ? {} : row.options,
  );
  if (secrets === null || !options.success) return { status: 'unreadable' };
  const current: SettingsValues = { ...options.data, ...secrets };
  const merged: SettingsValues = Object.fromEntries(
    Object.entries({ ...current, ...change.set }).filter(
      ([name]) => !change.clear.some((cleared) => cleared === name),
    ),
  );
  if (invalidSettings(merged).length > 0)
    return { status: 'invalid', revision };
  const split = splitSettings(merged);
  if (split === null) return { status: 'invalid', revision };
  if (
    merged.SMTP_HOST !== undefined &&
    merged.SMTP_PASSWORD !== undefined &&
    change.set.SMTP_PASSWORD === undefined &&
    SMTP_SERVER_KEYS.some((name) => current[name] !== merged[name])
  )
    return { status: 'smtp-password', revision };
  const resolved = resolveConfig(
    env,
    adminSettingsState.settings,
    split.options,
    split.secrets,
    plan,
  );
  if (resolved.status === 'invalid') return { status: 'invalid', revision };
  const changed = SETTINGS_KEYS.filter(
    (name) => current[name] !== merged[name],
  );
  if (resolved.exceeded.some((name) => changed.some((k) => k === name)))
    return { status: 'limit', revision };
  const previous = splitSettings(current);
  const before =
    previous === null
      ? null
      : resolveConfig(
          env,
          adminSettingsState.settings,
          previous.options,
          previous.secrets,
          plan,
        );
  return {
    status: 'ok',
    revision,
    split,
    resolved,
    transition: {
      before: before?.status === 'ok' ? before.config : null,
      after: resolved.config,
      changed,
    },
  };
}
