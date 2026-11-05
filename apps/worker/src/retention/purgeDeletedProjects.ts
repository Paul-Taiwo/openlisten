import {
  deleteBlocker,
  safeErrorDiagnostic,
  schema,
  type Db,
  type Logger,
} from '@openlisten/core';
import { asc, isNotNull, sql } from 'drizzle-orm';

import {
  PROJECT_PURGE_BLOCKED_LOG,
  PROJECT_PURGE_FAILED_LOG,
} from '../constants.ts';
import { drainProjects } from './drainProjects.ts';
import { removeProjects } from './removeProjects.ts';

const { projects } = schema;

async function purgeProject(
  db: Db,
  project: { id: string; workspaceId: string },
  logger: Logger,
): Promise<boolean> {
  const scope = sql`${projects.id} = ${project.id} and ${projects.deletedAt} is not null`;
  if (!(await drainProjects(db, scope))) return false;
  return db.transaction(async (tx) => {
    const blocker = await deleteBlocker(tx, project.workspaceId, project.id);
    if (blocker !== null) {
      logger.warn(
        { projectId: project.id, blocker },
        PROJECT_PURGE_BLOCKED_LOG,
      );
      return false;
    }
    return removeProjects(tx, scope);
  });
}

export async function purgeDeletedProjects(
  db: Db,
  logger: Logger,
): Promise<number> {
  const deleted = await db
    .select({ id: projects.id, workspaceId: projects.workspaceId })
    .from(projects)
    .where(isNotNull(projects.deletedAt))
    .orderBy(asc(projects.deletedAt));
  let purged = 0;
  for (const project of deleted) {
    try {
      if (await purgeProject(db, project, logger)) purged += 1;
    } catch (error) {
      logger.error(
        { projectId: project.id, ...safeErrorDiagnostic(error) },
        PROJECT_PURGE_FAILED_LOG,
      );
    }
  }
  return purged;
}
