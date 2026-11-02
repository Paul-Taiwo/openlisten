import type { McpPrincipal } from '@openlisten/core';

export function sameMcpPrincipal(
  left: McpPrincipal,
  right: McpPrincipal,
): boolean {
  return (
    left.tokenId === right.tokenId &&
    left.userId === right.userId &&
    left.workspaceId === right.workspaceId
  );
}
