import 'server-only';

import { classifySettings, readSettings, schema } from '@openlisten/core';
import { rssSourceConfigSchema } from '@openlisten/sources';
import { eq } from 'drizzle-orm';

import { CONNECTION_KEYS } from '../constants.ts';
import { isSecret } from './isSecret.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { runtimeConfig } from '../server/runtimeConfig.ts';
import { settingsDb } from '../server/settingsDb.ts';
import type { ConnectionKey, ConnectionsData } from '../types.ts';

const { sources } = schema;

export async function connectionsData(
  projectId: string,
): Promise<ConnectionsData> {
  const key = serverConfig().ENCRYPTION_KEY;
  const db = await settingsDb();
  const [stored, rows] = await Promise.all([
    readSettings(db, key),
    db
      .select({ type: sources.type, config: sources.config })
      .from(sources)
      .where(eq(sources.projectId, projectId)),
  ]);
  const saved = stored.status === 'ok' ? stored.values : {};
  const fromEnv = CONNECTION_KEYS.filter(
    (name) => (process.env[name] ?? '') !== '',
  );
  const effective = await runtimeConfig();
  const values: Partial<Record<ConnectionKey, string>> = {};
  for (const name of CONNECTION_KEYS) {
    if (isSecret(name)) continue;
    const value = effective.config[name];
    if (value !== undefined) values[name] = String(value);
  }
  const health = await classifySettings(db, process.env);
  return {
    status: health.status === 'damaged' ? 'unreadable' : health.status,
    problems: health.problems,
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
