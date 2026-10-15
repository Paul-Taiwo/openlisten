import 'server-only';

import { configSchema, readSettings, type Config } from '@openlisten/core';

import { serverConfig } from '../server/serverConfig.ts';
import { settingsDb } from '../server/settingsDb.ts';
import type { ConnectionsForm } from '../types.ts';

export async function formConfig(
  projectId: string,
  form: Pick<ConnectionsForm, 'set' | 'clear'>,
): Promise<Config | null> {
  const scope = await settingsDb(projectId);
  if (scope?.state !== 'ready') return null;
  const stored = await readSettings(
    scope.db,
    serverConfig().ENCRYPTION_KEY,
    scope.workspaceId,
  );
  if (stored.status === 'unreadable') return null;
  const values: Record<string, string | undefined> = {
    ...(stored.status === 'ok' ? stored.values : {}),
    ...form.set,
  };
  for (const name of form.clear) values[name] = process.env[name];
  const parsed = configSchema.safeParse({ ...process.env, ...values });
  return parsed.success ? parsed.data : null;
}
