import 'server-only';

import { classifySettings, readSettings, schema } from '@openlisten/core';
import { rssSourceConfigSchema } from '@openlisten/sources';
import { eq } from 'drizzle-orm';

import { CONNECTION_KEYS } from '../constants.ts';
import { connectionsStatus } from './connectionsStatus.ts';
import { isSecret } from './isSecret.ts';
import { routeRepairs } from '../routes/routeRepairs.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { runtimeConfig } from '../server/runtimeConfig.ts';
import { settingsDb } from '../server/settingsDb.ts';
import type { ConnectionKey, ConnectionsData } from '../types.ts';

const { sources } = schema;

export async function connectionsData(
  projectId: string,
): Promise<ConnectionsData> {
  const key = serverConfig().ENCRYPTION_KEY;
  const scope = await settingsDb(projectId);
  if (scope === null) throw new Error(`Project ${projectId} was not found`);
  const { db, workspaceId, state } = scope;
  const [stored, rows] = await Promise.all([
    readSettings(db, key, workspaceId),
    db
      .select({ type: sources.type, config: sources.config })
      .from(sources)
      .where(eq(sources.projectId, projectId)),
  ]);
  const saved =
    stored.status === 'ok' && state === 'ready' ? stored.values : {};
  const fromEnv = CONNECTION_KEYS.filter(
    (name) => (process.env[name] ?? '') !== '',
  );
  const effective = await runtimeConfig(projectId);
  const values: Partial<Record<ConnectionKey, string>> = {};
  for (const name of CONNECTION_KEYS) {
    if (isSecret(name)) continue;
    const value = effective.config[name];
    if (value !== undefined) values[name] = String(value);
  }
  const health = await classifySettings(db, process.env, workspaceId);
  return {
    projectId,
    status: connectionsStatus(state, health.status),
    problems: state === 'ready' ? health.problems : [],
    routeRepairs: await routeRepairs(scope),
    revision: stored.revision,
    stored: CONNECTION_KEYS.filter((name) => saved[name] !== undefined),
    fromEnv,
    secrets: CONNECTION_KEYS.filter(isSecret),
    values,
    sources: {
      hn: rows.length === 0 || rows.some((row) => row.type === 'hn'),
      lobsters:
        rows.length === 0 || rows.some((row) => row.type === 'lobsters'),
      rss: rows
        .filter((row) => row.type === 'rss')
        .map((row) => rssSourceConfigSchema.parse(row.config).url),
    },
  };
}
