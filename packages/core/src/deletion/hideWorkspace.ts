import { eq } from 'drizzle-orm';

import { WORKSPACE_DELETED } from '../constants.ts';
import { securityEvents, workspaces } from '../db/schema.ts';
import type { DbTransaction, DeleteBlocker } from '../types.ts';
import { lockWorkspaceMembers } from '../accounts/lockWorkspaceMembers.ts';
import { deleteBlocker } from './deleteBlocker.ts';

export async function hideWorkspace(
  tx: DbTransaction,
  request: {
    workspaceId: string;
    actorId: string;
    now: Date;
    name: string | null;
    authorize: (tx: DbTransaction) => Promise<boolean>;
  },
): Promise<'ok' | 'missing' | 'refused' | 'name' | DeleteBlocker> {
  await lockWorkspaceMembers(tx, request.workspaceId);
  const [workspace] = await tx
    .select({ name: workspaces.name, status: workspaces.status })
    .from(workspaces)
    .where(eq(workspaces.id, request.workspaceId))
    .for('update');
  if (workspace === undefined || workspace.status === 'deleting')
    return 'missing';
  if (!(await request.authorize(tx))) return 'refused';
  if (request.name !== null && request.name !== workspace.name) return 'name';
  const blocker = await deleteBlocker(tx, request.workspaceId);
  if (blocker !== null) return blocker;
  await tx
    .update(workspaces)
    .set({
      status: 'deleting',
      deletedAt: request.now,
      deletedBy: request.actorId,
    })
    .where(eq(workspaces.id, request.workspaceId));
  await tx.insert(securityEvents).values({
    at: request.now,
    actorUserId: request.actorId,
    workspaceId: request.workspaceId,
    operation: WORKSPACE_DELETED,
    result: 'ok',
    targetType: 'workspace',
    targetId: request.workspaceId,
  });
  return 'ok';
}
