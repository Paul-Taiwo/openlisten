import 'server-only';

import { schema, type Config } from '@openlisten/core';
import { rssSourceConfigSchema } from '@openlisten/sources';
import { and, eq, notInArray } from 'drizzle-orm';

import { CREDENTIAL_SOURCE_TYPES } from '../constants.ts';
import type { ConnectionsForm, DbTransaction } from '../types.ts';
import { credentialedSources } from './credentialedSources.ts';

const { sources } = schema;

export async function syncDraftSources(
  tx: DbTransaction,
  projectId: string,
  credentials: Config | null,
  config: Config,
  chosen: ConnectionsForm['sources'],
): Promise<void> {
  const existing = await tx
    .select()
    .from(sources)
    .where(eq(sources.projectId, projectId));
  const credentialed =
    credentials === null
      ? existing
          .filter((source) => CREDENTIAL_SOURCE_TYPES.includes(source.type))
          .map(({ type }) => ({ type, config: {} }))
      : credentialedSources(credentials);
  const wanted = [
    ...credentialed,
    chosen.hn ? { type: 'hn', config: {} } : null,
    chosen.lobsters ? { type: 'lobsters', config: {} } : null,
    ...chosen.rss.map((url) => ({ type: 'rss', config: { url } })),
  ].filter((source) => source !== null);
  const keyOf = (source: { type: string; config: Record<string, unknown> }) =>
    source.type === 'rss'
      ? `rss:${rssSourceConfigSchema.parse(source.config).url}`
      : source.type;
  const wantedKeys = new Set(wanted.map(keyOf));
  const kept = existing.filter((source) => wantedKeys.has(keyOf(source)));
  await tx.delete(sources).where(
    and(
      eq(sources.projectId, projectId),
      notInArray(
        sources.id,
        kept.map((source) => source.id),
      ),
    ),
  );
  const keptKeys = new Set(kept.map(keyOf));
  const added = wanted.filter((source) => !keptKeys.has(keyOf(source)));
  if (added.length > 0)
    await tx.insert(sources).values(
      added.map((source) => ({
        projectId,
        type: source.type,
        config: source.config,
        enabled: false,
        pollIntervalMinutes:
          source.type === 'x'
            ? config.X_POLL_INTERVAL_MINUTES
            : config.POLL_INTERVAL_MINUTES,
      })),
    );
}
