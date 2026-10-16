import 'server-only';

import {
  readOperatorSettings,
  readSettings,
  resolveConfig,
  splitSettings,
  type Config,
  type SettingsValues,
  type WorkspaceContext,
} from '@openlisten/core';

import { serverConfig } from '../server/serverConfig.ts';
import { settingsDb } from '../server/settingsDb.ts';
import type { ConnectionsForm } from '../types.ts';

export async function formConfig(
  context: WorkspaceContext,
  form: Pick<ConnectionsForm, 'set' | 'clear'>,
): Promise<Config | null> {
  const scope = await settingsDb(context);
  if (scope.state !== 'ready') return null;
  const [operator, stored] = await Promise.all([
    readOperatorSettings(scope.db),
    readSettings(scope.db, serverConfig().ENCRYPTION_KEY, scope.workspaceId),
  ]);
  if (operator.status !== 'ok' || stored.status === 'unreadable') return null;
  const values: SettingsValues = Object.fromEntries(
    Object.entries({
      ...(stored.status === 'ok'
        ? { ...stored.options, ...stored.secrets }
        : {}),
      ...form.set,
    }).filter(([name]) => !form.clear.some((cleared) => cleared === name)),
  );
  const split = splitSettings(values);
  if (split === null) return null;
  const resolved = resolveConfig(
    process.env,
    operator.settings,
    split.options,
    split.secrets,
  );
  return resolved.status === 'ok' ? resolved.config : null;
}
