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
import { currentState } from '../server/currentState.ts';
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
  const scope = await settingsDb(id.data);
  if (scope === null) return 'failed';
  const { db, workspaceId, state } = scope;
  if (state !== 'ready' && state !== 'locked') return 'unreadable';
  const health =
    state === 'locked'
      ? { status: 'locked' as const }
      : await classifySettings(db, process.env, workspaceId);
  const changing = Object.keys(set).length > 0 || clear.length > 0;
  if (health.status === 'ok' || (health.status === 'env-invalid' && changing)) {
    const refused = { password: false };
    const outcome = await writeSettings(
      db,
      process.env,
      workspaceId,
      { set, clear, revision },
      new Date(),
      {
        authorize: confirm,
        apply: async (tx, config) => {
          if ((await currentState(tx, workspaceId)) !== 'ready') return false;
          if ((await lockProject(tx, id.data, true)) === null) return false;
          if (
            (await addsFeeds(tx, id.data, sources.rss)) &&
            !(await confirm(tx))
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
    await lockSettings(tx, workspaceId);
    if ((await currentState(tx, workspaceId)) !== state) return 'unreadable';
    const credentials =
      health.status === 'no-key'
        ? (await effectiveConfig(tx, process.env, workspaceId)).config
        : null;
    if ((await lockProject(tx, id.data, true)) === null) return 'failed';
    if ((await addsFeeds(tx, id.data, sources.rss)) && !(await confirm(tx)))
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
