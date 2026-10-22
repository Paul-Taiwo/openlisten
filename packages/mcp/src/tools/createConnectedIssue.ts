import {
  connectedLinearBinding,
  resolveLinearAccess,
  workspaceFetch,
  type DbTransaction,
} from '@openlisten/core';
import {
  createLinearIssue,
  LinearUncertainError,
  LinearWithdrawnError,
} from '@openlisten/outputs';

import {
  MCP_LINEAR_UNAVAILABLE,
  MCP_LINEAR_UNCONFIRMED,
} from '../constants.ts';
import { sameMcpPrincipal } from '../server/sameMcpPrincipal.ts';
import type {
  ConnectedIssueTarget,
  LinearIssueToolResult,
  McpDeps,
} from '../types.ts';
import { McpToolError } from './mcpToolError.ts';
import { requireMcpCapability } from './requireMcpCapability.ts';

export async function createConnectedIssue(
  deps: McpDeps,
  target: ConnectedIssueTarget,
): Promise<LinearIssueToolResult> {
  const { db } = deps;
  const { project, context } = target;
  const authorize = async (tx: DbTransaction) => {
    const fresh = await requireMcpCapability(deps, 'linear-write', tx).catch(
      (error: unknown) => {
        if (error instanceof McpToolError) return null;
        throw error;
      },
    );
    return (
      fresh !== null &&
      sameMcpPrincipal(fresh.principal, context.principal) &&
      fresh.workspaceId === project.workspaceId
    );
  };
  const options = {
    timeoutMs: target.timeoutMs,
    now: deps.now,
    fetch: workspaceFetch(db, project.workspaceId, 'provider-oauth'),
  };
  const ready = await resolveLinearAccess(
    db,
    target.key,
    {
      routeId: target.routeId,
      projectId: project.id,
      workspaceId: project.workspaceId,
      now: deps.now,
      authorize,
    },
    (grant) => deps.refreshLinearGrant(grant, options),
  );
  const binding =
    ready.status === 'ready' ? connectedLinearBinding(ready.binding) : null;
  if (ready.status !== 'ready' || binding === null || ready.expiresAt === null)
    throw new McpToolError(MCP_LINEAR_UNAVAILABLE);
  const transport = deps.connectedLinearTransport(
    db,
    target.key,
    {
      binding,
      authorization: ready.authorization,
      expiresAt: ready.expiresAt,
      authorize,
    },
    options,
  );
  try {
    const issue = await createLinearIssue(transport, target.request);
    if ((await transport.settle(null)) !== 'finished')
      throw new McpToolError(MCP_LINEAR_UNCONFIRMED);
    return { issueUrl: issue.issueUrl, created: issue.created };
  } catch (error) {
    if (error instanceof LinearUncertainError)
      throw new McpToolError(MCP_LINEAR_UNCONFIRMED);
    if (error instanceof LinearWithdrawnError)
      throw new McpToolError(MCP_LINEAR_UNAVAILABLE);
    if (error instanceof McpToolError) throw error;
    await transport.settle(null);
    throw error;
  }
}
