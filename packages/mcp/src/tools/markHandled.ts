import { sameMcpPrincipal } from '../server/sameMcpPrincipal.ts';
import { setHandled } from '@openlisten/core';

import type { MarkHandledArgs, MarkHandledResult, McpDeps } from '../types.ts';
import { McpToolError } from './mcpToolError.ts';
import { requireOperatorSettings } from './requireOperatorSettings.ts';
import { resolveProject } from './resolveProject.ts';
import { requireMcpCapability } from './requireMcpCapability.ts';
import { MCP_AUTH_REFUSED, MCP_MENTION_REFUSED } from '../constants.ts';

export async function markHandled(
  deps: McpDeps,
  args: MarkHandledArgs,
): Promise<MarkHandledResult> {
  const context = await requireMcpCapability(deps, 'triage');
  await requireOperatorSettings(deps);
  const project = await resolveProject(
    deps.db,
    context.workspaceId,
    args.project,
  );
  const handled = await deps.db.transaction(async (tx) => {
    const fresh = await requireMcpCapability(deps, 'triage', tx);
    if (!sameMcpPrincipal(fresh.principal, context.principal))
      throw new McpToolError(MCP_AUTH_REFUSED);
    await requireOperatorSettings(deps, tx);
    return setHandled(tx, project.id, args.id, true);
  });
  if (handled === null) {
    throw new McpToolError(MCP_MENTION_REFUSED);
  }
  return { id: args.id, handled };
}
