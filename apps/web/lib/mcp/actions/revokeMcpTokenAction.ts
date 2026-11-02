'use server';

import { safeErrorDiagnostic, MCP_TOKEN_REVOKED } from '@openlisten/core';

import { cookies } from 'next/headers';

import { authorizedScope } from '../../auth/authorizedScope.ts';
import {
  MCP_TOKEN_ACTION_FAILED_LOG,
  SESSION_COOKIE,
} from '../../constants.ts';
import { mcpTokenRevokeInputSchema } from '../../schemas.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import { serverMcpTokens } from '../../server/serverMcpTokens.ts';
import type { McpTokenRevokeActionOutcome } from '../../types.ts';

export async function revokeMcpTokenAction(
  workspaceId: string,
  form: unknown,
): Promise<McpTokenRevokeActionOutcome> {
  try {
    const context = await authorizedScope(['issue-mcp'], { workspaceId });
    if (context === null) return { status: 'forbidden' };
    const parsed = mcpTokenRevokeInputSchema.safeParse(form);
    if (!parsed.success) return { status: 'invalid' };
    const session = (await cookies()).get(SESSION_COOKIE)?.value;
    if (session === undefined) return { status: 'forbidden' };
    const outcome = await serverMcpTokens().revoke(session, {
      ...parsed.data,
      workspaceId: context.workspaceId,
    });
    return { status: outcome === 'refused' ? 'forbidden' : outcome };
  } catch (error) {
    serverLogger().error(
      { operation: MCP_TOKEN_REVOKED, ...safeErrorDiagnostic(error) },
      MCP_TOKEN_ACTION_FAILED_LOG,
    );
    return { status: 'failed' };
  }
}
