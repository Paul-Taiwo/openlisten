import { schema, type Db } from '@openlisten/core';
import { eq } from 'drizzle-orm';

export async function projectWorkspace(
  db: Db,
  projectId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ workspaceId: schema.projects.workspaceId })
    .from(schema.projects)
    .where(eq(schema.projects.id, projectId));
  return row?.workspaceId ?? null;
}
