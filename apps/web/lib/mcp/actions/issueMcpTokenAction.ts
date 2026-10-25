'use server';

import {
  safeErrorDiagnostic,
  tenancyEnabled,
  MCP_TOKEN_ISSUED,
} from '@openlisten/core';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { stepUpProof } from '../../auth/stepUpProof.ts';
import { MCP_TOKEN_ACTION_FAILED_LOG } from '../../constants.ts';
import { mcpTokenIssueInputSchema } from '../../schemas.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import { serverMcpTokens } from '../../server/serverMcpTokens.ts';
import type { McpTokenIssueActionOutcome } from '../../types.ts';
import { mcpTokenView } from '../mcpTokenView.ts';

export async function issueMcpTokenAction(
  workspaceId: string,
  form: unknown,
  password: unknown,
): Promise<McpTokenIssueActionOutcome> {
  try {
    const admitted = await admitScopedAction(
      ['issue-mcp'],
      { workspaceId },
      mcpTokenIssueInputSchema,
      { grant: form, password },
    );
    if (admitted.status === 'refused') return { status: 'forbidden' };
    if (admitted.status === 'invalid') return { status: 'invalid' };
    const tenantIssuance = tenancyEnabled();
    if (
      !tenantIssuance &&
      (admitted.context.principal.kind !== 'session' ||
        !admitted.context.principal.superAdmin)
    ) {
      return { status: 'rollout-disabled' };
    }
    const proven = await stepUpProof(admitted.input.password);
    if (proven === null) return { status: 'password' };
    const service = serverMcpTokens();
    const issue = tenantIssuance ? service.issue : service.issueSuperAdmin;
    const outcome = await issue(
      proven.token,
      { ...admitted.input.grant, workspaceId: admitted.context.workspaceId },
      proven.proof,
    );
    if (outcome.status === 'refused') return { status: 'forbidden' };
    return outcome.status === 'issued'
      ? {
          status: 'issued',
          token: outcome.token,
          metadata: mcpTokenView(outcome.metadata),
        }
      : { status: outcome.status };
  } catch (error) {
    serverLogger().error(
      { operation: MCP_TOKEN_ISSUED, ...safeErrorDiagnostic(error) },
      MCP_TOKEN_ACTION_FAILED_LOG,
    );
    return { status: 'failed' };
  }
}
