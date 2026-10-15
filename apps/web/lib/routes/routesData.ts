import 'server-only';

import { schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { labelOptions } from '../feed/labelOptions.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import type { RoutesData, SetupDraft } from '../types.ts';

const { routes } = schema;

export async function routesData(
  draft: Pick<SetupDraft, 'id' | 'packs'>,
): Promise<RoutesData> {
  const [rows, labels] = await Promise.all([
    serverDb()
      .select({
        id: routes.id,
        name: routes.name,
        kind: routes.outputType,
        match: routes.match,
        briefs: routes.briefs,
      })
      .from(routes)
      .where(eq(routes.projectId, draft.id)),
    labelOptions(draft.packs),
  ]);
  return {
    canSave: serverConfig().ENCRYPTION_KEY !== undefined,
    labels,
    routes: rows.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      label: row.match.label ?? null,
      minRelevance: row.match.minRelevance ?? null,
      source: row.match.source ?? null,
      briefs: row.briefs,
    })),
  };
}
