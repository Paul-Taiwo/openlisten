'use server';

import {
  classifySettings,
  effectiveConfig,
  lockSettings,
  writeSettings,
} from '@openlisten/core';

import { settingsRepairable } from '../settingsRepairable.ts';
import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { authorizeChange } from '../../auth/authorizeChange.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import { PROJECT_SETTINGS_CAPABILITIES } from '../../constants.ts';
import { lockProject } from '../../projects/lockProject.ts';
import { saveConnectionsInputSchema } from '../../schemas.ts';
import { currentState } from '../../server/currentState.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type {
  ConnectionsForm,
  DbTransaction,
  SaveConnectionsOutcome,
} from '../../types.ts';
import { syncDraftSources } from '../syncDraftSources.ts';
import { settingsChangeKind } from '../../settings/settingsChangeKind.ts';
import { settingsAskPassword } from '../../settings/settingsAskPassword.ts';

export async function saveConnectionsAction(
  projectId: string,
  form: ConnectionsForm,
): Promise<SaveConnectionsOutcome> {
  const admitted = await admitScopedAction(
    PROJECT_SETTINGS_CAPABILITIES,
    { projectId },
    saveConnectionsInputSchema,
    { projectId, form },
  );
  if (admitted.status === 'refused') return 'failed';
  if (admitted.status === 'invalid') return 'invalid';
  const { context, input } = admitted;
  const { set, clear, revision, sources, password } = input.form;
  const { db, workspaceId, state } = await settingsDb(context);
  if (state !== 'ready' && state !== 'locked') return 'unreadable';
  const gate = await stepUpGate(
    context,
    (await settingsAskPassword(db, workspaceId, { set, clear }))
      ? password
      : null,
  );
  const live = (tx: DbTransaction) => gate.live(tx, context.capabilities);
  const health =
    state === 'locked'
      ? { status: 'locked' as const }
      : await classifySettings(db, process.env, workspaceId);
  const changing = Object.keys(set).length > 0 || clear.length > 0;
  const refused: { outcome: 'failed' | 'password' | null } = { outcome: null };
  const approval = { capabilities: context.capabilities, sensitive: false };
  if (
    health.status === 'ok' ||
    (health.status === 'damaged' && settingsRepairable(health.problems))
  ) {
    const outcome = await writeSettings(
      db,
      process.env,
      workspaceId,
      { set, clear, revision },
      new Date(),
      {
        authorize: live,
        approve: async (tx, transition) => {
          const kind = settingsChangeKind(transition, { set, clear });
          approval.capabilities =
            kind === 'raise'
              ? [...context.capabilities, 'spend']
              : context.capabilities;
          approval.sensitive = kind !== 'routine';
          const authorized = await authorizeChange(
            gate,
            tx,
            approval.capabilities,
            approval.sensitive,
          );
          if (authorized === 'failed') refused.outcome = 'failed';
          return authorized === 'ok';
        },
        apply: async (tx, config) => {
          if (
            (await currentState(tx, workspaceId)) !== 'ready' ||
            (await lockProject(tx, context, input.projectId, true)) === null
          )
            return false;
          const authorized = await authorizeChange(
            gate,
            tx,
            approval.capabilities,
            approval.sensitive,
          );
          if (authorized !== 'ok') {
            refused.outcome = authorized;
            return false;
          }
          await syncDraftSources(tx, input.projectId, config, sources);
          return true;
        },
      },
    );
    return refused.outcome ?? outcome;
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
    if ((await lockProject(tx, context, input.projectId, true)) === null)
      return 'failed';
    if (!(await live(tx))) return 'failed';
    await syncDraftSources(tx, input.projectId, credentials, sources);
    return 'ok';
  });
}
