import { eq } from 'drizzle-orm';

import { workspaces } from '../db/schema.ts';
import type { Db, DbTransaction } from '../types.ts';

export async function networkPolicyRevision(
  db: Db | DbTransaction,
  workspaceId: string,
): Promise<number> {
  const [row] = await db
    .select({ revision: workspaces.networkPolicyRevision })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  if (row === undefined) throw new Error('The workspace is missing');
  return row.revision;
}
