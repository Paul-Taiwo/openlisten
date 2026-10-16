'use server';

import {
  classifySettings,
  effectiveConfig,
  lockSettings,
  writeSettings,
} from '@openlisten/core';

import { settingsRepairable } from './settingsRepairable.ts';
import { actionScope } from '../auth/actionScope.ts';
import { stepUpGate } from '../auth/stepUpGate.ts';
import { PROJECT_SETTINGS_CAPABILITIES } from '../constants.ts';
import { lockProject } from '../projects/lockProject.ts';
import { connectionsFormSchema, projectIdSchema } from '../schemas.ts';
import { currentState } from '../server/currentState.ts';
import { settingsDb } from '../server/settingsDb.ts';
import type {
  ConnectionsForm,
  DbTransaction,
  SaveConnectionsOutcome,
} from '../types.ts';
import { addsFeeds } from './addsFeeds.ts';
import { syncDraftSources } from './syncDraftSources.ts';

export async function saveConnectionsAction(
  projectId: string,
  form: ConnectionsForm,
): Promise<SaveConnectionsOutcome> {
  const context = await actionScope(PROJECT_SETTINGS_CAPABILITIES, {
    projectId,
  });
  if (context === null) return 'failed';
  const parsed = connectionsFormSchema.safeParse(form);
  const id = projectIdSchema.safeParse(projectId);
  if (!parsed.success || !id.success) return 'invalid';
  const { set, clear, revision, sources, password } = parsed.data;
  const gate = await stepUpGate(context, password);
  const confirm = (tx: DbTransaction) => gate.holds(tx, context.capabilities);
  const { db, workspaceId, state } = await settingsDb(context);
  if (state !== 'ready' && state !== 'locked') return 'unreadable';
  const health =
    state === 'locked'
      ? { status: 'locked' as const }
      : await classifySettings(db, process.env, workspaceId);
  const changing = Object.keys(set).length > 0 || clear.length > 0;
  if (
    health.status === 'ok' ||
    (health.status === 'damaged' && settingsRepairable(health.problems))
  ) {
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
          if (
            (await currentState(tx, workspaceId)) !== 'ready' ||
            (await lockProject(tx, context, id.data, true)) === null
          )
            return false;
          if (
            (changing || (await addsFeeds(tx, id.data, sources.rss))) &&
            !(await confirm(tx))
          ) {
            refused.password = true;
            return false;
          }
          await syncDraftSources(tx, id.data, config, sources);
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
    const effective = await effectiveConfig(tx, process.env, workspaceId);
    const credentials =
      health.status === 'no-key' && effective.status === 'ok'
        ? effective.config
        : null;
    if ((await lockProject(tx, context, id.data, true)) === null)
      return 'failed';
    if ((await addsFeeds(tx, id.data, sources.rss)) && !(await confirm(tx)))
      return 'password';
    await syncDraftSources(tx, id.data, credentials, sources);
    return 'ok';
  });
}
