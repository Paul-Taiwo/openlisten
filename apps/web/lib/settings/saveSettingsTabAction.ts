'use server';

import {
  classifySettings,
  effectiveConfig,
  lockSettings,
  writeSettings,
} from '@openlisten/core';

import { confirmAdminPassword } from '../auth/confirmAdminPassword.ts';
import { requireSession } from '../auth/requireSession.ts';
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
  const health = await classifySettings(serverDb(), process.env);
  const changing = Object.keys(set).length > 0 || clear.length > 0;
  if (health.status === 'ok' || (health.status === 'env-invalid' && changing)) {
    const refused: { outcome: LiveSourcesOutcome | 'failed' } = {
      outcome: 'ok',
    };
    const outcome = await writeSettings(
      serverDb(),
      process.env,
      { set, clear, revision },
      new Date(),
      {
        authorize: async () =>
          password !== null && confirmAdminPassword(password),
        apply: async (tx, config) => {
          const project = await lockProject(tx, id.data, false);
          if (project === null) {
            refused.outcome = 'failed';
            return false;
          }
          if (choices === null) return true;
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
