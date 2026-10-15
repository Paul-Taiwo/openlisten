import 'server-only';

import { schema, type WorkspaceContext } from '@openlisten/core';
import { rssSourceConfigSchema } from '@openlisten/sources';
import { eq } from 'drizzle-orm';

import { runtimeConfig } from '../server/runtimeConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import type {
  ListenSourceType,
  LiveSourcesData,
  SettingsProject,
} from '../types.ts';
import { connectionsData } from './connectionsData.ts';
import { credentialedSources } from './credentialedSources.ts';

const { sources } = schema;

export async function liveSourcesData(
  context: WorkspaceContext,
  project: SettingsProject,
): Promise<LiveSourcesData> {
  const [connections, rows, effective] = await Promise.all([
    connectionsData(context, project.id),
    serverDb().select().from(sources).where(eq(sources.projectId, project.id)),
    runtimeConfig(context),
  ]);
  const credentialed = new Set(
    effective.status === 'unreadable'
      ? []
      : credentialedSources(effective.config).map((source) => source.type),
  );
  const row = (type: string) => rows.find((source) => source.type === type);
  const flags = (
    test: (type: ListenSourceType) => boolean,
  ): LiveSourcesData['listen'] => ({
    x: test('x'),
    reddit: test('reddit'),
    github: test('github'),
    bluesky: test('bluesky'),
    hn: test('hn'),
    lobsters: test('lobsters'),
  });
  return {
    projectName: project.product.name,
    connections,
    listen: flags((type) => row(type)?.enabled === true),
    ready: flags(
      (type) => type === 'hn' || type === 'lobsters' || credentialed.has(type),
    ),
    rss: rows
      .filter((source) => source.type === 'rss')
      .map((source) => ({
        url: rssSourceConfigSchema.parse(source.config).url,
        on: source.enabled,
      })),
    xPollIntervalMinutes:
      row('x')?.pollIntervalMinutes ?? effective.config.X_POLL_INTERVAL_MINUTES,
  };
}
