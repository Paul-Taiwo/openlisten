import { eq } from 'drizzle-orm';

import { workspaceSettings } from '../db/schema.ts';
import type { Db, DbTransaction } from '../types.ts';

export async function settingsRevision(
  db: Db | DbTransaction,
  workspaceId: string,
): Promise<number> {
  const [row] = await db
    .select({ revision: workspaceSettings.revision })
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId));
  return row?.revision ?? 0;
}
