import { unstable_rethrow } from 'next/navigation';

import { issueMcpTokenAction } from '../../lib/mcp/actions/issueMcpTokenAction.ts';
import { revokeMcpTokenAction } from '../../lib/mcp/actions/revokeMcpTokenAction.ts';
import { getMcpTokens } from '../../lib/mcp/queries/getMcpTokens.ts';
import { serverConfig } from '../../lib/server/serverConfig.ts';
import { McpTokensError } from './McpTokensError.tsx';
import { McpTokensScreen } from './McpTokensScreen.tsx';

export async function McpTokensSection({
  workspaceId,
  workspaceName,
  creatorEmail,
  navigationKey,
}: {
  workspaceId: string;
  workspaceName: string;
  creatorEmail: string;
  navigationKey: string;
}) {
  const data = await getMcpTokens(workspaceId).catch((error: unknown) => {
    unstable_rethrow(error);
    return null;
  });
  if (data === null) return <McpTokensError />;
  return (
    <McpTokensScreen
      key={`${workspaceId}:${navigationKey}`}
      data={data}
      workspaceName={workspaceName}
      mcpUrl={serverConfig().MCP_PUBLIC_URL ?? null}
      creatorEmail={creatorEmail}
      now={new Date().getTime()}
      issueAction={issueMcpTokenAction}
      revokeAction={revokeMcpTokenAction}
    />
  );
}
