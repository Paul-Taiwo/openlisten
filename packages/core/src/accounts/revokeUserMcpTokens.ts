import { and, eq, gt, isNull } from 'drizzle-orm';

import { MCP_TOKEN_REVOKED, MCP_TOKEN_TARGET } from '../constants.ts';
import { mcpTokens, securityEvents } from '../db/schema.ts';
import type { DbTransaction } from '../types.ts';

export async function revokeUserMcpTokens(
  tx: DbTransaction,
  userId: string,
  actorUserId: string | null,
  at: Date,
): Promise<void> {
  const revoked = await tx
    .update(mcpTokens)
    .set({ revokedAt: at })
    .where(
      and(
        eq(mcpTokens.createdBy, userId),
        isNull(mcpTokens.revokedAt),
        gt(mcpTokens.expiresAt, at),
      ),
    )
    .returning({ id: mcpTokens.id, workspaceId: mcpTokens.workspaceId });
  if (revoked.length === 0) return;
  await tx.insert(securityEvents).values(
    revoked.map(({ id, workspaceId }) => ({
      at,
      actorUserId,
      workspaceId,
      operation: MCP_TOKEN_REVOKED,
      result: 'ok',
      targetType: MCP_TOKEN_TARGET,
      targetId: id,
    })),
  );
}
