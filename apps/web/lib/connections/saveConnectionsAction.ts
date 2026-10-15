'use server';

import {
  classifySettings,
  effectiveConfig,
  writeSettings,
} from '@openlisten/core';

import { confirmAdminPassword } from '../auth/confirmAdminPassword.ts';
import { requireSession } from '../auth/requireSession.ts';
import { connectionsFormSchema, projectIdSchema } from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import { lockProject } from '../projects/lockProject.ts';
import type { ConnectionsForm, SaveConnectionsOutcome } from '../types.ts';
import { syncDraftSources } from './syncDraftSources.ts';

export async function saveConnectionsAction(
  projectId: string,
  form: ConnectionsForm,
): Promise<SaveConnectionsOutcome> {
  await requireSession();
  const parsed = connectionsFormSchema.safeParse(form);
  const id = projectIdSchema.safeParse(projectId);
  if (!parsed.success || !id.success) return 'invalid';
  const { set, clear, revision, sources, password } = parsed.data;
  const health = await classifySettings(serverDb(), process.env);
  const changing = Object.keys(set).length > 0 || clear.length > 0;
  if (health.status === 'ok' || (health.status === 'env-invalid' && changing))
    return writeSettings(
      serverDb(),
      process.env,
      { set, clear, revision },
      new Date(),
      {
        authorize: async () =>
          password !== null && confirmAdminPassword(password),
        apply: async (tx, config) => {
          if ((await lockProject(tx, id.data, true)) === null) return false;
          await syncDraftSources(tx, id.data, config, config, sources);
          return true;
        },
      },
    );
  if (changing) return health.status === 'no-key' ? 'no-key' : 'unreadable';
  const credentials =
    health.status === 'no-key'
      ? (await effectiveConfig(serverDb(), process.env)).config
      : null;
  const saved = await serverDb().transaction(async (tx) => {
    if ((await lockProject(tx, id.data, true)) === null) return false;
    await syncDraftSources(
      tx,
      id.data,
      credentials,
      credentials ?? serverConfig(),
      sources,
    );
    return true;
  });
  return saved ? 'ok' : 'failed';
}
