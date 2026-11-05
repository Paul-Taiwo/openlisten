import 'server-only';

import { schema, type Db } from '@openlisten/core';
import { and, eq, isNull } from 'drizzle-orm';
import { cookies } from 'next/headers';

import { WORKSPACE_COOKIE } from '../constants.ts';
import { projectIdSchema, workspaceIdSchema } from '../schemas.ts';
import type { ScopeTarget, WorkspaceChoice } from '../types.ts';
import { memberWorkspaces } from './memberWorkspaces.ts';

const { projects } = schema;

async function targetWorkspace(
  db: Db,
  target: ScopeTarget,
): Promise<string | null> {
  if ('workspaceId' in target) {
    const id = workspaceIdSchema.safeParse(target.workspaceId);
    return id.success ? id.data : null;
  }
  const id = projectIdSchema.safeParse(target.projectId);
  if (!id.success) return null;
  const [project] = await db
    .select({ workspaceId: projects.workspaceId })
    .from(projects)
    .where(and(eq(projects.id, id.data), isNull(projects.deletedAt)));
  return project === undefined ? null : project.workspaceId;
}

export async function scopeWorkspace(
  db: Db,
  userId: string,
  target: ScopeTarget | null,
): Promise<WorkspaceChoice> {
  const all = await memberWorkspaces(db, userId);
  if (target !== null) {
    const wanted = await targetWorkspace(db, target);
    const owner = all.find((workspace) => workspace.id === wanted);
    return owner === undefined
      ? { status: 'forbidden' }
      : { status: 'ok', workspace: owner, workspaces: all };
  }
  const wanted = (await cookies()).get(WORKSPACE_COOKIE)?.value;
  const [first] = all;
  const chosen = all.find((workspace) => workspace.id === wanted) ?? first;
  return chosen === undefined
    ? { status: 'none' }
    : { status: 'ok', workspace: chosen, workspaces: all };
}
