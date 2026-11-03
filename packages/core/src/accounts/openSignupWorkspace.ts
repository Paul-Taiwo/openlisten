import { SIGNUP_WORKSPACE_NAME } from '../constants.ts';
import { memberships, securityEvents, workspaces } from '../db/schema.ts';
import type { DbTransaction } from '../types.ts';
import { lockSignupRoom } from './lockSignupRoom.ts';

export async function openSignupWorkspace(
  tx: DbTransaction,
  userId: string,
  now: Date,
): Promise<boolean> {
  const live = await lockSignupRoom(tx);
  if (live?.room !== true) return false;
  const [workspace] = await tx
    .insert(workspaces)
    .values({ name: SIGNUP_WORKSPACE_NAME, plan: live.signup.plan })
    .returning({ id: workspaces.id });
  if (workspace === undefined) throw new Error('Workspace was not created');
  await tx.insert(memberships).values({
    userId,
    workspaceId: workspace.id,
    role: 'owner',
    createdAt: now,
  });
  await tx.insert(securityEvents).values([
    {
      at: now,
      actorUserId: userId,
      workspaceId: workspace.id,
      operation: 'workspace.created',
      result: 'ok',
      targetType: 'workspace',
      targetId: workspace.id,
    },
    {
      at: now,
      actorUserId: userId,
      workspaceId: workspace.id,
      operation: 'membership.created',
      result: 'ok',
      targetType: 'user',
      targetId: userId,
    },
  ]);
  return true;
}
