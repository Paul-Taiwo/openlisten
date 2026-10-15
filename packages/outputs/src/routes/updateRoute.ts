import {
  encryptSecret,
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
  await tx
    .update(schema.routes)
    .set({
      name: routeNameSchema.parse(route.name),
      match: routeMatchSchema.parse(route.match),
      outputType: output.kind,
      outputConfig: encryptSecret(JSON.stringify(output), encryptionKey),
      briefs: output.kind === 'linear' ? false : route.briefs,
    })
    .where(eq(schema.routes.id, routeId));
}
