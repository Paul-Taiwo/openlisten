import 'server-only';

import {
  LLM_MAX_OUTPUT_TOKENS_FLOOR,
  classifySettings,
  adminConfig,
  readSettings,
  schema,
  type WorkspaceContext,
} from '@openlisten/core';
import { rssSourceConfigSchema } from '@openlisten/sources';
import { eq } from 'drizzle-orm';

import { AI_PRICE_KEYS, CONNECTION_KEYS } from '../../constants.ts';
import { connectionsStatus } from '../connectionsStatus.ts';
import { isSecret } from '../isSecret.ts';
import { settingsRepairable } from '../settingsRepairable.ts';
import { routeRepairs } from '../../routes/routeRepairs.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import { runtimeConfig } from '../../server/runtimeConfig.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type { ConnectionKey, ConnectionsData } from '../../types.ts';

const { sources } = schema;

export async function getConnections(
  context: WorkspaceContext,
  projectId: string,
): Promise<ConnectionsData> {
  const key = serverConfig().ENCRYPTION_KEY;
  const scope = await settingsDb(context);
  const { db, workspaceId, state } = scope;
  const [stored, rows] = await Promise.all([
    readSettings(db, key, workspaceId),
    db
      .select({ type: sources.type, config: sources.config })
      .from(sources)
      .where(eq(sources.projectId, projectId)),
  ]);
  const saved =
    stored.status === 'ok' && state === 'ready'
      ? { ...stored.options, ...stored.secrets }
      : {};
  const effective = await runtimeConfig(context);
  const values: Partial<Record<ConnectionKey, string>> = {};
  for (const name of CONNECTION_KEYS) {
    if (isSecret(name)) continue;
    const value =
      effective.status === 'ok' ? effective.config[name] : saved[name];
    if (value !== undefined) values[name] = String(value);
  }
  const health = await classifySettings(db, process.env, workspaceId);
  const adminConfigState = await adminConfig(db, process.env);
  return {
    projectId,
    status: connectionsStatus(state, health.status),
    problems: state === 'ready' ? health.problems : [],
    repairable:
      state === 'ready' &&
      health.status === 'damaged' &&
      settingsRepairable(health.problems),
    routeRepairs: await routeRepairs(scope),
    revision: stored.revision,
    stored: CONNECTION_KEYS.filter((name) => saved[name] !== undefined),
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
    adminAi:
      adminConfigState.status === 'ok'
        ? {
            prices: Object.fromEntries(
              AI_PRICE_KEYS.flatMap((name) => {
                const price = adminConfigState.config[name];
                return price === undefined ? [] : [[name, String(price)]];
              }),
            ),
            minOutputTokens: LLM_MAX_OUTPUT_TOKENS_FLOOR,
            maxOutputTokens:
              adminConfigState.limits.LLM_MAX_OUTPUT_TOKENS_LIMIT,
            jevModels: adminConfigState.limits.JEV_MODELS,
          }
        : null,
  };
}
