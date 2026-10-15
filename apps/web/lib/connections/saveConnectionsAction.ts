'use server';

import {
  classifySettings,
  effectiveConfig,
  lockSettings,
  writeSettings,
} from '@openlisten/core';

import { passwordGate } from '../auth/passwordGate.ts';
import { requireSession } from '../auth/requireSession.ts';
import { lockProject } from '../projects/lockProject.ts';
import { connectionsFormSchema, projectIdSchema } from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { settingsDb } from '../server/settingsDb.ts';
import type { ConnectionsForm, SaveConnectionsOutcome } from '../types.ts';
import { addsFeeds } from './addsFeeds.ts';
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
  const confirm = passwordGate(password);
  const db = await settingsDb();
  const health = await classifySettings(db, process.env);
  const changing = Object.keys(set).length > 0 || clear.length > 0;
  if (health.status === 'ok' || (health.status === 'env-invalid' && changing)) {
    const refused = { password: false };
    const outcome = await writeSettings(
      db,
      process.env,
      { set, clear, revision },
      new Date(),
      {
        authorize: confirm,
        apply: async (tx, config) => {
          if ((await lockProject(tx, id.data, true)) === null) return false;
          if (
            (await addsFeeds(tx, id.data, sources.rss)) &&
            !(await confirm())
          ) {
            refused.password = true;
            return false;
          }
          await syncDraftSources(tx, id.data, config, config, sources);
          return true;
        },
      },
    );
    return refused.password ? 'password' : outcome;
  }
  if (changing) return health.status === 'no-key' ? 'no-key' : 'unreadable';
  return db.transaction(async (tx) => {
    await lockSettings(tx);
    const credentials =
      health.status === 'no-key'
        ? (await effectiveConfig(tx, process.env)).config
        : null;
    if ((await lockProject(tx, id.data, true)) === null) return 'failed';
    if ((await addsFeeds(tx, id.data, sources.rss)) && !(await confirm()))
      return 'password';
    await syncDraftSources(
      tx,
      id.data,
      credentials,
      credentials ?? serverConfig(),
      sources,
    );
    return 'ok';
  });
}
