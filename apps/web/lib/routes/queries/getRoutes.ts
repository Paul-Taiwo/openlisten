import 'server-only';

import { schema, type WorkspaceContext } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { getLabelOptions } from '../../feed/queries/getLabelOptions.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type { RoutesData, SetupDraft } from '../../types.ts';
import { routeRepairs } from '../routeRepairs.ts';
import { routesBlocked } from '../routesBlocked.ts';

const { routes } = schema;

export async function getRoutes(
  context: WorkspaceContext,
  draft: Pick<SetupDraft, 'id' | 'packs'>,
): Promise<RoutesData> {
  const [scope, rows, labels] = await Promise.all([
    settingsDb(context),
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
    getLabelOptions(draft.packs),
  ]);
  const blocked = routesBlocked(
    scope.state,
    serverConfig().ENCRYPTION_KEY !== undefined,
  );
  return {
    canSave: blocked === null,
    canRemove: blocked !== 'suspended',
    blocked,
    routeRepairs: await routeRepairs(scope),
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
