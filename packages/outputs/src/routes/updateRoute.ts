import {
  encryptBound,
  routeContext,
  routeMatchSchema,
  schema,
  type DbTransaction,
} from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { outputConfigSchema, routeNameSchema } from '../schemas.ts';
import type { RouteUpdate } from '../types.ts';

export async function updateRoute(
  tx: DbTransaction,
  encryptionKey: string,
  routeId: string,
  route: RouteUpdate,
): Promise<void> {
  const output = outputConfigSchema.parse(route.output);
  const [project] = await tx
    .select({ workspaceId: schema.projects.workspaceId })
    .from(schema.routes)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.routes.projectId))
    .where(eq(schema.routes.id, routeId));
  if (project === undefined) throw new Error('Route was not found');
  await tx
    .update(schema.routes)
    .set({
      name: routeNameSchema.parse(route.name),
      match: routeMatchSchema.parse(route.match),
      outputType: output.kind,
      outputConfig: encryptBound(
        JSON.stringify(output),
        encryptionKey,
        routeContext(project.workspaceId, routeId),
      ),
      briefs: output.kind === 'linear' ? false : route.briefs,
    })
    .where(eq(schema.routes.id, routeId));
}
