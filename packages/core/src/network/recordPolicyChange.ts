import { eq, sql } from 'drizzle-orm';

import { NETWORK_EXCEPTION_TARGET, SETTINGS_ROW_ID } from '../constants.ts';
import { instanceState, securityEvents, workspaces } from '../db/schema.ts';
import type { DbTransaction, OutboundScope, PolicyChange } from '../types.ts';

export async function recordPolicyChange(
  tx: DbTransaction,
  scope: OutboundScope,
  change: PolicyChange,
  now: Date,
): Promise<void> {
  if (scope.kind === 'workspace')
    await tx
      .update(workspaces)
      .set({
        networkPolicyRevision: sql`${workspaces.networkPolicyRevision} + 1`,
      })
      .where(eq(workspaces.id, scope.workspaceId));
  else
    await tx
      .update(instanceState)
      .set({
        networkPolicyRevision: sql`${instanceState.networkPolicyRevision} + 1`,
      })
      .where(eq(instanceState.id, SETTINGS_ROW_ID));
  await tx.insert(securityEvents).values({
    at: now,
    actorUserId: change.actorUserId,
    workspaceId: scope.kind === 'workspace' ? scope.workspaceId : null,
    operation: change.operation,
    result: 'ok',
    targetType: NETWORK_EXCEPTION_TARGET,
    targetId: change.exceptionId,
  });
}
