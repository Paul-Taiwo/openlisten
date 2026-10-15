import {
  encryptSecret,
  routeMatchSchema,
  schema,
  type Db,
  type DbTransaction,
} from '@openlisten/core';

import { outputConfigSchema, routeNameSchema } from '../schemas.ts';
import type { NewRoute } from '../types.ts';

export async function addRoute(
  db: Db | DbTransaction,
  encryptionKey: string,
  route: NewRoute,
): Promise<string> {
  const match = routeMatchSchema.parse(route.match);
  const output = outputConfigSchema.parse(route.output);
  const name = routeNameSchema.parse(route.name ?? null);
  const [row] = await db
    .insert(schema.routes)
    .values({
      projectId: route.projectId,
      name,
      match,
      outputType: output.kind,
      outputConfig: encryptSecret(JSON.stringify(output), encryptionKey),
      briefs: route.briefs,
    })
    .returning({ id: schema.routes.id });
  if (!row) throw new Error('Route was not saved');
  return row.id;
}
