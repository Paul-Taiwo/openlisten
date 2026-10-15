import 'server-only';

import { routeMatchSchema, schema, type Db } from '@openlisten/core';
import { isDeepStrictEqual } from 'node:util';
import { and, eq } from 'drizzle-orm';

import type { RouteChangeFields } from '../types.ts';

const { projects, routes } = schema;

export async function routeUntouched(
  db: Db,
  workspaceId: string,
  projectId: string,
  change: Extract<RouteChangeFields, { op: 'update' }>,
): Promise<'missing' | 'untouched' | 'requested'> {
  const [row] = await db
    .select({
      name: routes.name,
      kind: routes.outputType,
      match: routes.match,
      briefs: routes.briefs,
    })
    .from(routes)
    .innerJoin(projects, eq(projects.id, routes.projectId))
    .where(
      and(
        eq(projects.workspaceId, workspaceId),
        eq(routes.id, change.id),
        eq(routes.projectId, projectId),
      ),
    );
  if (row === undefined) return 'missing';
  const destination =
    change.output.kind !== row.kind ||
    Object.entries(change.output).some(
      ([field, value]) => field !== 'kind' && value !== '',
    );
  const untouched =
    !destination &&
    change.name === row.name &&
    isDeepStrictEqual(
      routeMatchSchema.parse(change.match),
      routeMatchSchema.parse(row.match),
    ) &&
    (row.kind === 'linear' ? false : change.briefs) === row.briefs;
  return untouched ? 'untouched' : 'requested';
}
