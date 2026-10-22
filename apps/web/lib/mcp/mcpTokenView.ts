import type { McpTokenMetadata } from '@openlisten/core';

import type { McpTokenView } from '../types.ts';

export function mcpTokenView(token: McpTokenMetadata): McpTokenView {
  return {
    id: token.id,
    workspaceId: token.workspaceId,
    createdBy: token.createdBy,
    name: token.name,
    scopes: token.scopes,
    createdAt: token.createdAt.toISOString(),
    expiresAt: token.expiresAt.toISOString(),
    lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
    revokedAt: token.revokedAt?.toISOString() ?? null,
  };
}
