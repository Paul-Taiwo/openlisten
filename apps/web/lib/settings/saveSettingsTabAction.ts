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
import { projectIdSchema, settingsTabFormSchema } from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { serverDb } from '../server/serverDb.ts';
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
  const { set, clear, revision, sources: choices, password } = parsed.data;
  const packs = await serverPacks();
  const confirm = passwordGate(password);
  const feeds = choices === null ? [] : choices.rss.map((feed) => feed.url);
  const health = await classifySettings(serverDb(), process.env);
  const changing = Object.keys(set).length > 0 || clear.length > 0;
  if (health.status === 'ok' || (health.status === 'env-invalid' && changing)) {
    const refused: { outcome: LiveSourcesOutcome | 'failed' | 'password' } = {
      outcome: 'ok',
    };
    const outcome = await writeSettings(
      serverDb(),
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
          if (choices === null) return true;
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
          return refused.outcome === 'ok';
        },
      },
    );
    return outcome === 'failed' && refused.outcome !== 'ok'
      ? refused.outcome
      : outcome;
  }
  if (changing) return health.status === 'no-key' ? 'no-key' : 'unreadable';
  if (choices === null) return 'ok';
  return serverDb().transaction(async (tx) => {
    await lockSettings(tx);
    const credentials =
      health.status === 'no-key'
        ? (await effectiveConfig(tx, process.env)).config
        : null;
    const project = await lockProject(tx, id.data, false);
    if (project === null) return 'failed';
    if ((await addsFeeds(tx, id.data, feeds)) && !(await confirm()))
      return 'password';
    return syncLiveSources(
      tx,
      project,
      credentials,
      credentials ?? serverConfig(),
      packs,
      choices,
    );
  });
}
