import { randomUUID } from 'node:crypto';

import {
  encryptBound,
  routeContext,
  routeMatchSchema,
  schema,
  type DbTransaction,
} from '@openlisten/core';

import { count, eq } from 'drizzle-orm';

import { ROUTES_PER_PROJECT_MAX } from '../constants.ts';
import { outputConfigSchema, routeNameSchema } from '../schemas.ts';
import type { NewRoute } from '../types.ts';
import { RouteLimitError } from './routeLimitError.ts';

export async function addRoute(
  tx: DbTransaction,
  encryptionKey: string,
  route: NewRoute,
): Promise<string> {
  const id = route.id ?? randomUUID();
  const [project] = await tx
    .select({ workspaceId: schema.projects.workspaceId })
    .from(schema.projects)
    .where(eq(schema.projects.id, route.projectId))
    .for('update');
  if (project === undefined) throw new Error('Route project was not found');
  const [saved] = await tx
    .select({ routes: count() })
    .from(schema.routes)
    .where(eq(schema.routes.projectId, route.projectId));
  if ((saved?.routes ?? 0) >= ROUTES_PER_PROJECT_MAX)
    throw new RouteLimitError(route.projectId);
  const match = routeMatchSchema.parse(route.match);
  const output = outputConfigSchema.parse(route.output);
  const name = routeNameSchema.parse(route.name ?? null);
  const [row] = await tx
    .insert(schema.routes)
    .values({
      id,
      projectId: route.projectId,
      name,
      match,
      outputType: output.kind,
      outputConfig: encryptBound(
        JSON.stringify(output),
        encryptionKey,
        routeContext(project.workspaceId, id),
      ),
      briefs: route.briefs,
      connectionId: route.connectionId,
    })
    .returning({ id: schema.routes.id });
  if (!row) throw new Error('Route was not saved');
  return row.id;
}
