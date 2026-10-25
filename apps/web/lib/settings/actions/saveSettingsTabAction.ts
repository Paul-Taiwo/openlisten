'use server';

import {
  classifySettings,
  effectiveConfig,
  adminConfig,
  lockSettings,
  writeSettings,
} from '@openlisten/core';

import { settingsRepairable } from '../../connections/settingsRepairable.ts';
import { actionOrigin } from '../../auth/actionOrigin.ts';
import { actionScope } from '../../auth/actionScope.ts';
import { authorizeChange } from '../../auth/authorizeChange.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import { settingsTabCapabilities } from '../settingsTabCapabilities.ts';
import { syncLiveSources } from '../../connections/syncLiveSources.ts';
import { lockProject } from '../../projects/lockProject.ts';
import { applySchedule } from '../applySchedule.ts';
import { settingsChangeKind } from '../settingsChangeKind.ts';
import { settingsAskPassword } from '../settingsAskPassword.ts';
import { projectIdSchema, settingsTabFormSchema } from '../../schemas.ts';
import { currentState } from '../../server/currentState.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import { serverPacks } from '../../server/serverPacks.ts';
import type {
  DbTransaction,
  LiveSourcesOutcome,
  SettingsTabForm,
  SettingsTabOutcome,
} from '../../types.ts';

export async function saveSettingsTabAction(
  projectId: string,
  form: SettingsTabForm,
): Promise<SettingsTabOutcome> {
  if (!(await actionOrigin())) return 'failed';
  const parsed = settingsTabFormSchema.safeParse(form);
  const id = projectIdSchema.safeParse(projectId);
  if (!parsed.success || !id.success) return 'invalid';
  const {
    set,
    clear,
    revision,
    sources: choices,
    brief,
    password,
  } = parsed.data;
  const needed = settingsTabCapabilities(parsed.data);
  const context = await actionScope(needed, { projectId: id.data });
  if (context === null) return 'failed';
  const packs = await serverPacks();
  const { db, workspaceId, state } = await settingsDb(context);
  if (state !== 'ready' && state !== 'locked') return 'unreadable';
  const gate = await stepUpGate(
    context,
    (await settingsAskPassword(db, workspaceId, { set, clear }))
      ? password
      : null,
  );
  const live = (tx: DbTransaction) => gate.live(tx, needed);
  const health =
    state === 'locked'
      ? { status: 'locked' as const }
      : await classifySettings(db, process.env, workspaceId);
  const changing = Object.keys(set).length > 0 || clear.length > 0;
  if (
    health.status === 'ok' ||
    (health.status === 'damaged' && settingsRepairable(health.problems))
  ) {
    const refused: { outcome: LiveSourcesOutcome | 'failed' | 'password' } = {
      outcome: 'ok',
    };
    const approval = { capabilities: needed, sensitive: false };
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
            kind === 'raise' ? [...needed, 'spend'] : needed;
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
        apply: async (tx, config, limits) => {
          if ((await currentState(tx, workspaceId)) !== 'ready') return false;
          const project = await lockProject(tx, context, id.data, false);
          if (project === null) {
            refused.outcome = 'failed';
            return false;
          }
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
          if (choices !== null) {
            refused.outcome = await syncLiveSources(
              tx,
              project,
              config,
              limits.POLL_INTERVAL_FLOOR_MINUTES,
              packs,
              choices,
            );
            if (refused.outcome !== 'ok') return false;
          }
          if (brief !== null) await applySchedule(tx, id.data, brief);
          return true;
        },
      },
    );
    return outcome === 'failed' && refused.outcome !== 'ok'
      ? refused.outcome
      : outcome;
  }
  if (changing) return health.status === 'no-key' ? 'no-key' : 'unreadable';
  if (choices === null && brief === null) return 'ok';
  return db.transaction(async (tx) => {
    await lockSettings(tx, workspaceId);
    if ((await currentState(tx, workspaceId)) !== state) return 'unreadable';
    const adminConfigState = await adminConfig(tx, process.env);
    if (adminConfigState.status !== 'ok') return 'unreadable';
    const effective = await effectiveConfig(tx, process.env, workspaceId);
    const credentials =
      health.status === 'no-key' && effective.status === 'ok'
        ? effective.config
        : null;
    const project = await lockProject(tx, context, id.data, false);
    if (project === null) return 'failed';
    if (!(await live(tx))) return 'failed';
    if (choices !== null) {
      const synced = await syncLiveSources(
        tx,
        project,
        credentials,
        adminConfigState.limits.POLL_INTERVAL_FLOOR_MINUTES,
        packs,
        choices,
      );
      if (synced !== 'ok') return synced;
    }
    if (brief !== null) await applySchedule(tx, id.data, brief);
    return 'ok';
  });
}
