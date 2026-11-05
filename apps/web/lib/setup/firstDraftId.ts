import 'server-only';

import { schema, type Db, type DbTransaction } from '@openlisten/core';
import { and, eq, isNull } from 'drizzle-orm';

const { projects } = schema;

export async function firstDraftId(
  db: Db | DbTransaction,
  workspaceId: string,
): Promise<string | null> {
  const [draft] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.workspaceId, workspaceId),
        eq(projects.draft, true),
        isNull(projects.deletedAt),
      ),
    )
    .limit(1);
  return draft === undefined ? null : draft.id;
}
