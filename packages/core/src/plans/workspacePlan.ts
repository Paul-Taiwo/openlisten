import { eq } from 'drizzle-orm';

import { workspaces } from '../db/schema.ts';
import type { Db, DbTransaction, PlanId } from '../types.ts';

export async function workspacePlan(
  db: Db | DbTransaction,
  workspaceId: string,
): Promise<PlanId> {
  const [row] = await db
    .select({ plan: workspaces.plan })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return row?.plan ?? 'unlimited';
}
