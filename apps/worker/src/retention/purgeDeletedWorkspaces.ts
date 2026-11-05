import {
  deleteBlocker,
  safeErrorDiagnostic,
  schema,
  type Db,
  type Logger,
} from '@openlisten/core';
import { and, asc, eq } from 'drizzle-orm';

import {
  WORKSPACE_PURGE_BLOCKED_LOG,
  WORKSPACE_PURGE_FAILED_LOG,
} from '../constants.ts';
import { drainProjects } from './drainProjects.ts';
import { removeProjects } from './removeProjects.ts';

const { destinationRemovalEvidence, projects, workspaces } = schema;

async function purgeWorkspace(
  db: Db,
  workspaceId: string,
  logger: Logger,
): Promise<boolean> {
  const scope = eq(projects.workspaceId, workspaceId);
  if (!(await drainProjects(db, scope))) return false;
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
    if (!(await removeProjects(tx, scope))) return false;
    await tx
      .delete(destinationRemovalEvidence)
      .where(eq(destinationRemovalEvidence.workspaceId, workspaceId));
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
