import { eq } from 'drizzle-orm';

import {
  destinationConnections,
  oauthApplications,
  routes,
} from '../db/schema.ts';
import type { DbTransaction } from '../types.ts';

export async function currentRoute(
  tx: DbTransaction,
  snapshot: { id: string; projectId: string; connectionId: string | null },
): Promise<
  | { status: 'gone' | 'paused' }
  | { status: 'current'; route: typeof routes.$inferSelect }
> {
  const [row] = await tx
    .select({
      route: routes,
      state: destinationConnections.state,
      enabled: oauthApplications.enabled,
    })
    .from(routes)
    .leftJoin(
      destinationConnections,
      eq(destinationConnections.id, routes.connectionId),
    )
    .leftJoin(
      oauthApplications,
      eq(oauthApplications.id, destinationConnections.applicationId),
    )
    .where(eq(routes.id, snapshot.id));
  if (
    row?.route.projectId !== snapshot.projectId ||
    row.route.connectionId !== snapshot.connectionId
  )
    return { status: 'gone' };
  if (
    row.route.connectionId !== null &&
    (row.state !== 'active' || row.enabled !== true)
  )
    return { status: 'paused' };
  return { status: 'current', route: row.route };
}
