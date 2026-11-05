import { and, eq, isNull } from 'drizzle-orm';

import { PROJECT_DELETED } from '../constants.ts';
import { projects, securityEvents, sources } from '../db/schema.ts';
import type { DbTransaction, DeleteBlocker } from '../types.ts';
import { deleteBlocker } from './deleteBlocker.ts';

export async function hideProject(
  tx: DbTransaction,
  request: {
    workspaceId: string;
    projectId: string;
    actorId: string;
    now: Date;
    name: string | null;
    authorize: (tx: DbTransaction) => Promise<boolean>;
  },
): Promise<'ok' | 'missing' | 'refused' | 'name' | DeleteBlocker> {
  const [project] = await tx
    .select({
      name: projects.name,
      draft: projects.draft,
      sample: projects.sample,
    })
    .from(projects)
    .where(
      and(
        eq(projects.id, request.projectId),
        eq(projects.workspaceId, request.workspaceId),
        isNull(projects.deletedAt),
      ),
    )
    .for('update');
  if (project === undefined) return 'missing';
  if (!(await request.authorize(tx))) return 'refused';
  if (!project.draft && !project.sample && request.name !== project.name)
    return 'name';
  const blocker = await deleteBlocker(
    tx,
    request.workspaceId,
    request.projectId,
  );
  if (blocker !== null) return blocker;
  await tx
    .update(projects)
    .set({ deletedAt: request.now, deletedBy: request.actorId })
    .where(eq(projects.id, request.projectId));
  await tx
    .update(sources)
    .set({ enabled: false })
    .where(eq(sources.projectId, request.projectId));
  await tx.insert(securityEvents).values({
    at: request.now,
    actorUserId: request.actorId,
    workspaceId: request.workspaceId,
    operation: PROJECT_DELETED,
    result: 'ok',
    targetType: 'project',
    targetId: request.projectId,
  });
  return 'ok';
}
