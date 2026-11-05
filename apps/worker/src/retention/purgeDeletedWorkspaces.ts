import {
  deleteBlocker,
  safeErrorDiagnostic,
  schema,
  type Db,
  type Logger,
  tryLockRoute,
} from '@openlisten/core';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import {
  PRUNE_HISTORY_ROWS,
  PURGE_ROUTES_PER_PASS,
  WORKSPACE_PURGE_BLOCKED_LOG,
  WORKSPACE_PURGE_FAILED_LOG,
} from '../constants.ts';

const {
  briefs,
  destinationAbandonments,
  destinationConnections,
  destinationRemovalEvidence,
  destinationRequests,
  mentions,
  oauthIntents,
  projects,
  providerCleanup,
  routes,
  workspaces,
} = schema;

async function purgeWorkspace(
  db: Db,
  workspaceId: string,
  logger: Logger,
): Promise<boolean> {
  const owned = db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.workspaceId, workspaceId));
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
  if (left !== undefined) return false;
  return db.transaction(async (tx) => {
    const [workspace] = await tx
      .select({ status: workspaces.status })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));
    if (workspace?.status !== 'deleting') return false;
    const blocker = await deleteBlocker(tx, workspaceId);
    if (blocker !== null) {
      logger.warn({ workspaceId, blocker }, WORKSPACE_PURGE_BLOCKED_LOG);
      return false;
    }
    const scoped = tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    const [pinned] = await tx.execute<{ held: boolean }>(
      sql`select (select count(*) from ${projects} where ${projects.workspaceId} = ${workspaceId}) <> (select count(*) from (select 1 from ${projects} where ${projects.workspaceId} = ${workspaceId} for update skip locked) as free) as held`,
    );
    if (pinned?.held !== false) return false;
    const [late] = await tx
      .select({ id: mentions.id })
      .from(mentions)
      .where(inArray(mentions.projectId, scoped))
      .limit(1);
    if (late !== undefined) return false;
    const [sending] = await tx.execute<{ held: boolean }>(
      sql`select (select count(*) from ${briefs} where ${briefs.projectId} in (${scoped})) <> (select count(*) from (select 1 from ${briefs} where ${briefs.projectId} in (${scoped}) for update skip locked) as free) as held`,
    );
    if (sending?.held !== false) return false;
    await tx
      .delete(providerCleanup)
      .where(inArray(providerCleanup.projectId, scoped));
    await tx
      .delete(destinationRemovalEvidence)
      .where(eq(destinationRemovalEvidence.workspaceId, workspaceId));
    await tx
      .delete(destinationAbandonments)
      .where(inArray(destinationAbandonments.projectId, scoped));
    await tx
      .delete(destinationRequests)
      .where(inArray(destinationRequests.projectId, scoped));
    await tx
      .delete(oauthIntents)
      .where(inArray(oauthIntents.projectId, scoped));
    await tx
      .delete(destinationConnections)
      .where(inArray(destinationConnections.projectId, scoped));
    await tx.delete(projects).where(eq(projects.workspaceId, workspaceId));
    const gone = await tx
      .delete(workspaces)
      .where(
        and(eq(workspaces.id, workspaceId), eq(workspaces.status, 'deleting')),
      )
      .returning({ id: workspaces.id });
    return gone.length > 0;
  });
}

export async function purgeDeletedWorkspaces(
  db: Db,
  logger: Logger,
): Promise<number> {
  const deleting = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.status, 'deleting'))
    .orderBy(asc(workspaces.deletedAt));
  let purged = 0;
  for (const { id } of deleting) {
    try {
      if (await purgeWorkspace(db, id, logger)) purged += 1;
    } catch (error) {
      logger.error(
        { workspaceId: id, ...safeErrorDiagnostic(error) },
        WORKSPACE_PURGE_FAILED_LOG,
      );
    }
  }
  return purged;
}
