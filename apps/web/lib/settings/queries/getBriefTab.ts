import 'server-only';

import { schema, type WorkspaceContext } from '@openlisten/core';
import { and, asc, eq, ne } from 'drizzle-orm';

import { ROUTE_KINDS } from '../../constants.ts';
import { getConnections } from '../../connections/queries/getConnections.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { BriefTabData, ReadyConfig } from '../../types.ts';
import { projectBrief } from '../projectBrief.ts';

const { projects, routes } = schema;

export async function getBriefTab(
  context: WorkspaceContext,
  ready: ReadyConfig,
  projectId: string,
): Promise<BriefTabData> {
  const [brief, connections, rows] = await Promise.all([
    projectBrief(ready, projectId),
    getConnections(context, projectId),
    serverDb()
      .select({
        id: routes.id,
        name: routes.name,
        kind: routes.outputType,
        briefs: routes.briefs,
      })
      .from(routes)
      .innerJoin(projects, eq(projects.id, routes.projectId))
      .where(
        and(
          eq(routes.projectId, projectId),
          eq(projects.workspaceId, context.workspaceId),
          ne(routes.outputType, 'linear'),
        ),
      )
      .orderBy(asc(routes.id)),
  ]);
  return {
    ...brief,
    connections,
    destinations: rows.map(({ id, name, kind, briefs }) => {
      const kindName =
        ROUTE_KINDS.find((option) => option.value === kind)?.label ?? kind;
      return {
        id,
        label: name === null ? kindName : `${kindName} · ${name}`,
        briefs,
      };
    }),
  };
}
