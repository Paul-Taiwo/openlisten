import { randomUUID } from 'node:crypto';

import {
  encryptBound,
  routeContext,
  routeMatchSchema,
  schema,
  type Db,
  type DbTransaction,
} from '@openlisten/core';

import { eq } from 'drizzle-orm';

import { outputConfigSchema, routeNameSchema } from '../schemas.ts';
import type { NewRoute } from '../types.ts';

export async function addRoute(
  db: Db | DbTransaction,
  encryptionKey: string,
  route: NewRoute,
): Promise<string> {
  const id = route.id ?? randomUUID();
  const [project] = await db
    .select({ workspaceId: schema.projects.workspaceId })
    .from(schema.projects)
    .where(eq(schema.projects.id, route.projectId));
  if (project === undefined) throw new Error('Route project was not found');
  const match = routeMatchSchema.parse(route.match);
  const output = outputConfigSchema.parse(route.output);
  const name = routeNameSchema.parse(route.name ?? null);
  const [row] = await db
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
