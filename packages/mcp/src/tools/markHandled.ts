import { sameMcpPrincipal } from '../server/sameMcpPrincipal.ts';
import { setMentionState } from '@openlisten/core';

import type { MarkHandledArgs, MarkHandledResult, McpDeps } from '../types.ts';
import { McpToolError } from './mcpToolError.ts';
import { requireAdminSettings } from './requireAdminSettings.ts';
import { resolveProject } from './resolveProject.ts';
import { requireMcpCapability } from './requireMcpCapability.ts';
import { MCP_AUTH_REFUSED, MCP_MENTION_REFUSED } from '../constants.ts';

export async function markHandled(
  deps: McpDeps,
  args: MarkHandledArgs,
): Promise<MarkHandledResult> {
  const context = await requireMcpCapability(deps, 'triage');
  await requireAdminSettings(deps);
  const project = await resolveProject(
    deps.db,
    context.workspaceId,
    args.project,
  );
  const handled = await deps.db.transaction(async (tx) => {
    const fresh = await requireMcpCapability(deps, 'triage', tx);
    if (!sameMcpPrincipal(fresh.principal, context.principal))
      throw new McpToolError(MCP_AUTH_REFUSED);
    await requireAdminSettings(deps, tx);
    return setMentionState(tx, project.id, args.id, 'handled');
  });
  if (handled === null) {
    throw new McpToolError(MCP_MENTION_REFUSED);
  }
  return { id: args.id, handled };
}
