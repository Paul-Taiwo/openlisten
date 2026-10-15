import 'server-only';

import { schema, type Project } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import type { DbTransaction } from '../types.ts';

const { projects } = schema;

export async function lockProject(
  tx: DbTransaction,
  projectId: string,
  draft: boolean,
): Promise<Project | null> {
  const [project] = await tx
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.draft, draft)))
    .for('update');
  return project ?? null;
}
