import 'server-only';

import { schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import type { DbTransaction } from '../types.ts';

const { projects } = schema;

export async function lockDraft(
  tx: DbTransaction,
  projectId: string,
): Promise<boolean> {
  const [draft] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.draft, true)))
    .for('update');
  return draft !== undefined;
}
