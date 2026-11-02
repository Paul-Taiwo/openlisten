import {
  MCP_REVOKE_PROBLEMS,
  MCP_SCOPE_COPY,
  MCP_UI,
} from '../../lib/constants.ts';
import type { McpRevokeProps } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { McpNotice } from './McpNotice.tsx';

export function McpRevokeView({
  token,
  workspaceName,
  pending,
  problem,
  onRevoke,
  onCancel,
}: McpRevokeProps) {
  return (
    <>
      <h2 tabIndex={-1}>{MCP_UI.revokeTitle}</h2>
      <p className="mcp-muted">
        {MCP_UI.revokeLead.replace('{workspace}', workspaceName)}
      </p>
      <dl className="mcp-facts">
        <div>
          <dt>{MCP_UI.token}</dt>
          <dd>{token.name}</dd>
        </div>
        <div>
          <dt>{MCP_UI.createdBy}</dt>
          <dd>{token.creatorEmail ?? MCP_UI.unknownCreator}</dd>
        </div>
        <div>
          <dt>{MCP_UI.access}</dt>
          <dd>
            {token.scopes.map((scope) => MCP_SCOPE_COPY[scope].name).join(', ')}
          </dd>
        </div>
      </dl>
      {problem === null ? null : (
        <McpNotice
          title={MCP_UI.revokeError}
          body={MCP_REVOKE_PROBLEMS[problem]}
          error
        />
      )}
      {problem === 'forbidden' ||
      problem === 'missing' ||
      problem === 'invalid' ? (
        <Button asChild variant="outline" className="mcp-action">
          <a href="?section=mcp">{MCP_UI.reload}</a>
        </Button>
      ) : null}
      <p className="mcp-small mcp-muted">{MCP_UI.revokeHelp}</p>
      <div className="mcp-actions">
        <Button
          variant="outline"
          className="mcp-action mcp-revoke"
          disabled={pending || (problem !== null && problem !== 'failed')}
          onClick={onRevoke}
        >
          {pending ? MCP_UI.revoking : MCP_UI.revokeSubmit}
        </Button>
        <Button
          variant="outline"
          className="mcp-action"
          disabled={pending}
          onClick={onCancel}
        >
          {MCP_UI.cancel}
        </Button>
      </div>
    </>
  );
}
