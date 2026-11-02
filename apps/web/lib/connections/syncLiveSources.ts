import 'server-only';

import {
  projectPacks,
  schema,
  type Config,
  type Project,
  type RegionPack,
} from '@openlisten/core';
import { rssSourceConfigSchema } from '@openlisten/sources';
import { eq } from 'drizzle-orm';

import { CREDENTIAL_SOURCE_TYPES, LISTEN_SOURCE_TYPES } from '../constants.ts';
import { xQuery } from '../setup/xQuery.ts';
import type {
  DbTransaction,
  ListenSourceType,
  LiveSources,
  LiveSourcesOutcome,
} from '../types.ts';
import { credentialedSources } from './credentialedSources.ts';

const { sources } = schema;

export async function syncLiveSources(
  tx: DbTransaction,
  project: Project,
  credentials: Config | null,
  floor: number,
  packs: RegionPack[],
  choices: LiveSources,
): Promise<LiveSourcesOutcome> {
  const rows = await tx
    .select()
    .from(sources)
    .where(eq(sources.projectId, project.id))
    .for('update');
  const single = (type: string) => rows.find((row) => row.type === type);
  const ready = new Set(
    credentials === null
      ? []
      : credentialedSources(credentials).map((source) => source.type),
  );
  const starting = (type: ListenSourceType) =>
    choices.listen[type] && single(type)?.enabled !== true;
  if (
    LISTEN_SOURCE_TYPES.some(
      (type) =>
        CREDENTIAL_SOURCE_TYPES.includes(type) &&
        starting(type) &&
        !ready.has(type),
    )
  )
    return 'credentials';
  if (starting('x')) {
    if (!choices.xConsent) return 'x-consent';
    if (
      credentials === null ||
      xQuery(credentials, project, projectPacks(packs, project)).status !== 'ok'
    )
      return 'x-query';
  }
  for (const type of LISTEN_SOURCE_TYPES) {
    const row = single(type);
    const on = choices.listen[type];
    const stored = row === undefined ? null : row.pollIntervalMinutes;
    const pollIntervalMinutes =
      type === 'x' ? choices.xPollIntervalMinutes : stored;
    if (
      pollIntervalMinutes !== null &&
      pollIntervalMinutes !== stored &&
      pollIntervalMinutes < floor
    )
      return 'limit';
    if (row === undefined) {
      if (on)
        await tx.insert(sources).values({
          projectId: project.id,
          type,
          enabled: true,
          pollIntervalMinutes,
        });
      continue;
    }
    if (row.enabled !== on || row.pollIntervalMinutes !== pollIntervalMinutes)
      await tx
        .update(sources)
        .set({ enabled: on, pollIntervalMinutes })
        .where(eq(sources.id, row.id));
  }
  const feeds = rows.filter((row) => row.type === 'rss');
  const submitted = new Map(choices.rss.map((feed) => [feed.url, feed.on]));
  for (const [url, on] of submitted) {
    const row = feeds.find(
      (feed) => rssSourceConfigSchema.parse(feed.config).url === url,
    );
    if (row === undefined) {
      if (on)
        await tx.insert(sources).values({
          projectId: project.id,
          type: 'rss',
          config: { url },
          enabled: true,
        });
      continue;
    }
    if (row.enabled !== on)
      await tx
        .update(sources)
        .set({ enabled: on })
        .where(eq(sources.id, row.id));
  }
  return 'ok';
}
