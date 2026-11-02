import 'server-only';

import { capRule, schema, sourceInterval } from '@openlisten/core';
import { rssSourceConfigSchema } from '@openlisten/sources';
import { eq } from 'drizzle-orm';

import { FREE_SOURCES } from '../constants.ts';
import { serverDb } from '../server/serverDb.ts';
import type {
  ListenSourceType,
  ProjectSources,
  ReadyConfig,
  SettingsProject,
} from '../types.ts';
import { credentialedSources } from './credentialedSources.ts';

const { projects, sources } = schema;

export async function projectSources(
  { config, limits }: ReadyConfig,
  project: SettingsProject,
): Promise<ProjectSources> {
  const [rows, [capped]] = await Promise.all([
    serverDb().select().from(sources).where(eq(sources.projectId, project.id)),
    serverDb()
      .select({ xCapUsd: projects.xCapUsd })
      .from(projects)
      .where(eq(projects.id, project.id)),
  ]);
  const rule = capRule('x', config, limits);
  const credentialed = new Set(
    credentialedSources(config).map((source) => source.type),
  );
  const row = (type: string) => rows.find((source) => source.type === type);
  const flags = (
    test: (type: ListenSourceType) => boolean,
  ): ProjectSources['listen'] => ({
    x: test('x'),
    reddit: test('reddit'),
    github: test('github'),
    bluesky: test('bluesky'),
    hn: test('hn'),
    lobsters: test('lobsters'),
  });
  return {
    projectName: project.product.name,
    listen: flags((type) => row(type)?.enabled === true),
    ready: flags(
      (type) =>
        FREE_SOURCES.some((free) => free === type) || credentialed.has(type),
    ),
    rss: rows
      .filter((source) => source.type === 'rss')
      .map((source) => ({
        url: rssSourceConfigSchema.parse(source.config).url,
        on: source.enabled,
      })),
    xPollIntervalMinutes: sourceInterval(
      'x',
      row('x')?.pollIntervalMinutes ?? null,
      config,
      limits,
    ),
    xPollIntervalOverride: row('x')?.pollIntervalMinutes ?? null,
    xCapUsd: Math.min(capped?.xCapUsd ?? rule.defaultUsd, rule.maxUsd),
    xInterval: {
      workspaceMinutes: config.X_POLL_INTERVAL_MINUTES,
      floorMinutes: limits.POLL_INTERVAL_FLOOR_MINUTES,
    },
  };
}
