import 'server-only';

import { routeMatchSchema, schema, type Db } from '@openlisten/core';
import {
  mergeRouteOutput,
  manualOutputConfigSchema,
  readRouteOutput,
} from '@openlisten/outputs';
import { isDeepStrictEqual } from 'node:util';
import { and, eq } from 'drizzle-orm';

import { serverLogger } from '../server/serverLogger.ts';
import type { DbTransaction, RouteChangeFields, RoutePlan } from '../types.ts';

const { routes } = schema;

export async function planRouteUpdate(
  db: Db | DbTransaction,
  key: string,
  workspaceId: string,
  projectId: string,
  change: Extract<RouteChangeFields, { op: 'update' }>,
): Promise<RoutePlan> {
  const [row] = await db
    .select()
    .from(routes)
    .where(and(eq(routes.id, change.id), eq(routes.projectId, projectId)));
  if (row === undefined) return { status: 'missing' };
  const saved = readRouteOutput(row, key, workspaceId, serverLogger());
  const replacement = manualOutputConfigSchema.safeParse(change.output);
  const output =
    saved !== null
      ? mergeRouteOutput(saved, change.output)
      : replacement.success
        ? replacement.data
        : null;
  if (
    output === null ||
    (row.connectionId !== null && !isDeepStrictEqual(output, saved))
  )
    return { status: 'invalid' };
  const update = {
    name: change.name,
    match: routeMatchSchema.parse(change.match),
    output,
    briefs: output.kind === 'linear' ? false : change.briefs,
  };
  const unchanged =
    update.name === row.name &&
    isDeepStrictEqual(update.match, routeMatchSchema.parse(row.match)) &&
    update.briefs === row.briefs &&
    isDeepStrictEqual(output, saved);
  if (unchanged) return { status: 'unchanged' };
  return {
    status: 'changed',
    update,
    outputChanged: saved === null || !isDeepStrictEqual(output, saved),
  };
}
