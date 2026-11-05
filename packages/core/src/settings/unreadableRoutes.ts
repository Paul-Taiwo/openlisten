import { and, eq, isNull } from 'drizzle-orm';

import { decryptBound } from '../crypto/decryptBound.ts';
import { routeContext } from '../crypto/routeContext.ts';
import { projects, routes } from '../db/schema.ts';
import type {
  Db,
  DbTransaction,
  RouteValidator,
  UnreadableRoute,
} from '../types.ts';

function readable(
  outputConfig: string,
  key: string,
  context: string,
  validRoute: RouteValidator,
): boolean {
  try {
    return validRoute(JSON.parse(decryptBound(outputConfig, key, context)));
  } catch {
    return false;
  }
}

export async function unreadableRoutes(
  db: Db | DbTransaction,
  key: string,
  workspaceId: string,
  validRoute: RouteValidator,
): Promise<UnreadableRoute[]> {
  const rows = await db
    .select({
      id: routes.id,
      projectId: routes.projectId,
      outputConfig: routes.outputConfig,
    })
    .from(routes)
    .innerJoin(projects, eq(projects.id, routes.projectId))
    .where(
      and(eq(projects.workspaceId, workspaceId), isNull(projects.deletedAt)),
    );
  return rows
    .filter(
      (route) =>
        !readable(
          route.outputConfig,
          key,
          routeContext(workspaceId, route.id),
          validRoute,
        ),
    )
    .map(({ id, projectId }) => ({ id, projectId }));
}
