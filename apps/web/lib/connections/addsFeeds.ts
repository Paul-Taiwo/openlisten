import 'server-only';

import { schema } from '@openlisten/core';
import { rssSourceConfigSchema } from '@openlisten/sources';
import { and, eq } from 'drizzle-orm';

import type { DbTransaction } from '../types.ts';

const { sources } = schema;

export async function addsFeeds(
  tx: DbTransaction,
  projectId: string,
  urls: string[],
): Promise<boolean> {
  const rows = await tx
    .select({ config: sources.config })
    .from(sources)
    .where(and(eq(sources.projectId, projectId), eq(sources.type, 'rss')))
    .for('update');
  const saved = new Set(
    rows.map((row) => rssSourceConfigSchema.parse(row.config).url),
  );
  return urls.some((url) => !saved.has(url));
}
