import {
  authorizeWorkspace,
  type Capability,
  type DbTransaction,
} from '@openlisten/core';

import { MCP_AUTH_REFUSED } from '../constants.ts';
import type { McpContext, McpDeps } from '../types.ts';
import { McpToolError } from './mcpToolError.ts';

export async function requireMcpCapability(
  deps: McpDeps,
  capability: Capability,
  transaction?: DbTransaction,
): Promise<McpContext> {
  const principal = await deps.authenticate(transaction);
  if (principal === null) throw new McpToolError(MCP_AUTH_REFUSED);
  const context = await authorizeWorkspace(
    transaction ?? deps.db,
    principal,
    principal.workspaceId,
    capability,
    deps.now(),
  );
  if (context === null) throw new McpToolError(MCP_AUTH_REFUSED);
  return { ...context, principal };
}
