import { schema, type Db, type Route } from '@openlisten/core';
import { and, eq, inArray, max } from 'drizzle-orm';

const { deliveries } = schema;

export async function leastRecentlyTried(
  db: Db,
  projectRoutes: Route[],
  mentionIds: string[],
): Promise<Route[]> {
  const tried = new Map(
    (
      await db
        .select({ routeId: deliveries.routeId, at: max(deliveries.updatedAt) })
        .from(deliveries)
        .where(
          and(
            inArray(deliveries.mentionId, mentionIds),
            eq(deliveries.status, 'retrying'),
          ),
        )
        .groupBy(deliveries.routeId)
    ).map((row) => [row.routeId, row.at?.getTime() ?? 0]),
  );
  return projectRoutes.toSorted(
    (a, b) => (tried.get(a.id) ?? 0) - (tried.get(b.id) ?? 0),
  );
}
