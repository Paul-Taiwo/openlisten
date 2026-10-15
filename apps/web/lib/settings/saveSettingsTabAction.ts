'use server';

import {
  classifySettings,
  effectiveConfig,
  lockSettings,
  writeSettings,
} from '@openlisten/core';

import { passwordGate } from '../auth/passwordGate.ts';
import { requireSession } from '../auth/requireSession.ts';
import { addsFeeds } from '../connections/addsFeeds.ts';
import { syncLiveSources } from '../connections/syncLiveSources.ts';
import { lockProject } from '../projects/lockProject.ts';
import { applySchedule } from './applySchedule.ts';
import { projectIdSchema, settingsTabFormSchema } from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { settingsDb } from '../server/settingsDb.ts';
import { serverPacks } from '../server/serverPacks.ts';
import type {
  LiveSourcesOutcome,
  SettingsTabForm,
  SettingsTabOutcome,
} from '../types.ts';

export async function saveSettingsTabAction(
  projectId: string,
  form: SettingsTabForm,
): Promise<SettingsTabOutcome> {
  await requireSession();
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
  const packs = await serverPacks();
  const confirm = passwordGate(password);
  const feeds = choices === null ? [] : choices.rss.map((feed) => feed.url);
  const db = await settingsDb();
  const health = await classifySettings(db, process.env);
  const changing = Object.keys(set).length > 0 || clear.length > 0;
  if (health.status === 'ok' || (health.status === 'env-invalid' && changing)) {
    const refused: { outcome: LiveSourcesOutcome | 'failed' | 'password' } = {
      outcome: 'ok',
    };
    const outcome = await writeSettings(
      db,
      process.env,
      { set, clear, revision },
      new Date(),
      {
        authorize: confirm,
        apply: async (tx, config) => {
          const project = await lockProject(tx, id.data, false);
          if (project === null) {
            refused.outcome = 'failed';
            return false;
          }
          if (choices !== null) {
            if ((await addsFeeds(tx, id.data, feeds)) && !(await confirm())) {
              refused.outcome = 'password';
              return false;
            }
            refused.outcome = await syncLiveSources(
              tx,
              project,
              config,
              config,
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
    await lockSettings(tx);
    const credentials =
      health.status === 'no-key'
        ? (await effectiveConfig(tx, process.env)).config
        : null;
    const project = await lockProject(tx, id.data, false);
    if (project === null) return 'failed';
    if (choices !== null) {
      if ((await addsFeeds(tx, id.data, feeds)) && !(await confirm()))
        return 'password';
      const synced = await syncLiveSources(
        tx,
        project,
        credentials,
        credentials ?? serverConfig(),
        packs,
        choices,
      );
      if (synced !== 'ok') return synced;
    }
    if (brief !== null) await applySchedule(tx, id.data, brief);
    return 'ok';
  });
}
