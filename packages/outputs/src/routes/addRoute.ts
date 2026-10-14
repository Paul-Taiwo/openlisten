import {
  encryptSecret,
  routeMatchSchema,
  schema,
  type Db,
} from '@openlisten/core';

import { outputConfigSchema } from '../schemas.ts';
import type { NewRoute } from '../types.ts';

export async function addRoute(
  db: Db,
  encryptionKey: string,
  route: NewRoute,
): Promise<string> {
  const match = routeMatchSchema.parse(route.match);
  const output = outputConfigSchema.parse(route.output);
  const [row] = await db
    .insert(schema.routes)
    .values({
      projectId: route.projectId,
      match,
      outputType: output.kind,
      outputConfig: encryptSecret(JSON.stringify(output), encryptionKey),
      briefs: route.briefs,
    })
    .returning({ id: schema.routes.id });
  if (!row) throw new Error('Route was not saved');
  return row.id;
}
