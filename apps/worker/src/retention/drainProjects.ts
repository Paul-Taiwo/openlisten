import { schema, type Db, tryLockRoute } from '@openlisten/core';
import { eq, inArray, sql, type SQL } from 'drizzle-orm';

import { PRUNE_HISTORY_ROWS, PURGE_ROUTES_PER_PASS } from '../constants.ts';

const { mentions, projects, routes } = schema;

export async function drainProjects(db: Db, scope: SQL): Promise<boolean> {
  const owned = db.select({ id: projects.id }).from(projects).where(scope);
  const routeIds = await db
    .select({ id: routes.id })
    .from(routes)
    .where(inArray(routes.projectId, owned))
    .limit(PURGE_ROUTES_PER_PASS);
  for (const { id } of routeIds) {
    const removed = await db.transaction(async (tx) => {
      if (!(await tryLockRoute(tx, id))) return false;
      await tx.delete(routes).where(eq(routes.id, id));
      return true;
    });
    if (!removed) return false;
  }
  if (routeIds.length === PURGE_ROUTES_PER_PASS) return false;
  await db.execute(
    sql`delete from ${mentions} where ${mentions.id} in (select ${mentions.id} from ${mentions} where ${mentions.projectId} in (${owned}) limit ${PRUNE_HISTORY_ROWS} for update skip locked)`,
  );
  const [left] = await db
    .select({ id: mentions.id })
    .from(mentions)
    .where(inArray(mentions.projectId, owned))
    .limit(1);
  return left === undefined;
}
