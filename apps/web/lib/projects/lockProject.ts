import 'server-only';

import { schema, type Project } from '@openlisten/core';
import { and, eq, isNull } from 'drizzle-orm';

import { recheckScope } from '../auth/recheckScope.ts';
import type { ActionContext, DbTransaction } from '../types.ts';

const { projects } = schema;

export async function lockProject(
  tx: DbTransaction,
  context: ActionContext,
  projectId: string,
  draft: boolean,
): Promise<Project | null> {
  const [project] = await tx
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.workspaceId, context.workspaceId),
        eq(projects.id, projectId),
        eq(projects.draft, draft),
        isNull(projects.deletedAt),
      ),
    )
    .for('update');
  if (project === undefined || !(await recheckScope(tx, context))) return null;
  return project;
}
