import { eq } from 'drizzle-orm';

import { SETTINGS_ROW_ID } from '../constants.ts';
import { instanceState, workspaces } from '../db/schema.ts';
import type {
  DbTransaction,
  OutboundScope,
  PolicyScopeLock,
} from '../types.ts';

export async function lockPolicyScope(
  tx: DbTransaction,
  scope: OutboundScope,
): Promise<PolicyScopeLock | null> {
  if (scope.kind === 'workspace') {
    const [row] = await tx
      .select({
        status: workspaces.status,
        revision: workspaces.networkPolicyRevision,
      })
      .from(workspaces)
      .where(eq(workspaces.id, scope.workspaceId))
      .for('update');
    return row === undefined
      ? null
      : { active: row.status === 'active', revision: row.revision };
  }
  const [row] = await tx
    .select({ revision: instanceState.networkPolicyRevision })
    .from(instanceState)
    .where(eq(instanceState.id, SETTINGS_ROW_ID))
    .for('update');
  return row === undefined ? null : { active: true, revision: row.revision };
}
