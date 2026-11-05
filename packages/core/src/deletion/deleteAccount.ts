import { and, asc, eq, inArray, ne } from 'drizzle-orm';

import { ACCOUNT_DELETE_ATTEMPTS, ACCOUNT_DELETED } from '../constants.ts';
import {
  memberships,
  securityEvents,
  users,
  workspaces,
} from '../db/schema.ts';
import type { AccountDeleteOutcome, Db, DbTransaction } from '../types.ts';
import { lockSuperAdmins } from '../accounts/lockSuperAdmins.ts';
import { lockWorkspaceMembers } from '../accounts/lockWorkspaceMembers.ts';
import { superAdminDemotion } from '../accounts/superAdminDemotion.ts';
import { deleteBlocker } from './deleteBlocker.ts';
import { hideWorkspace } from './hideWorkspace.ts';

async function memberOf(tx: DbTransaction, userId: string) {
  const rows = await tx
    .select({ id: memberships.workspaceId })
    .from(memberships)
    .where(eq(memberships.userId, userId))
    .orderBy(asc(memberships.workspaceId));
  return rows.map(({ id }) => id);
}

async function attempt(
  tx: DbTransaction,
  request: {
    userId: string;
    now: Date;
    authorize: (tx: DbTransaction) => Promise<boolean>;
  },
): Promise<AccountDeleteOutcome | 'retry'> {
  await lockSuperAdmins(tx);
  const known = await memberOf(tx, request.userId);
  for (const id of known) await lockWorkspaceMembers(tx, id);
  if (known.length > 0)
    await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(inArray(workspaces.id, known))
      .orderBy(asc(workspaces.id))
      .for('update');
  const [user] = await tx
    .select({ superAdmin: users.superAdmin })
    .from(users)
    .where(eq(users.id, request.userId))
    .for('update');
  if (user === undefined) return { status: 'refused' };
  const ids = await memberOf(tx, request.userId);
  if (ids.join() !== known.join()) return 'retry';
  if (!(await request.authorize(tx))) return { status: 'refused' };
  if (
    user.superAdmin &&
    (await superAdminDemotion(tx, request.userId)) === 'last'
  )
    return { status: 'last-super-admin' };
  const solo: string[] = [];
  for (const id of ids) {
    const [workspace] = await tx
      .select({ name: workspaces.name, status: workspaces.status })
      .from(workspaces)
      .where(eq(workspaces.id, id))
      .for('update');
    if (workspace === undefined || workspace.status === 'deleting') continue;
    const others = await tx
      .select({ role: memberships.role, disabledAt: users.disabledAt })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.workspaceId, id),
          ne(memberships.userId, request.userId),
        ),
      );
    if (others.length === 0) {
      const blocker = await deleteBlocker(tx, id);
      if (blocker !== null)
        return { status: blocker, workspace: workspace.name };
      solo.push(id);
      continue;
    }
    const [mine] = await tx
      .select({ role: memberships.role })
      .from(memberships)
      .where(
        and(
          eq(memberships.workspaceId, id),
          eq(memberships.userId, request.userId),
        ),
      );
    const owners = others.filter(
      (other) => other.role === 'owner' && other.disabledAt === null,
    );
    if (mine?.role === 'owner' && owners.length === 0)
      return { status: 'last-owner', workspace: workspace.name };
  }
  for (const id of solo) {
    const hidden = await hideWorkspace(tx, {
      workspaceId: id,
      actorId: request.userId,
      now: request.now,
      name: null,
      authorize: () => Promise.resolve(true),
    });
    if (hidden !== 'ok') throw new Error('Workspace changed during deletion');
  }
  await tx.insert(securityEvents).values({
    at: request.now,
    actorUserId: request.userId,
    operation: ACCOUNT_DELETED,
    result: 'ok',
    targetType: 'user',
    targetId: request.userId,
  });
  await tx.delete(users).where(eq(users.id, request.userId));
  return { status: 'ok' };
}

export async function deleteAccount(
  db: Db,
  request: {
    userId: string;
    now: Date;
    authorize: (tx: DbTransaction) => Promise<boolean>;
  },
): Promise<AccountDeleteOutcome> {
  for (let tries = 0; tries < ACCOUNT_DELETE_ATTEMPTS; tries += 1) {
    const outcome = await db.transaction((tx) => attempt(tx, request));
    if (outcome !== 'retry') return outcome;
  }
  return { status: 'busy' };
}
