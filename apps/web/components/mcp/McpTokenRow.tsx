import { MCP_SCOPE_COPY, MCP_UI } from '../../lib/constants.ts';
import { formatMcpTokenDate } from '../../lib/mcp/formatMcpTokenDate.ts';
import type { McpTokenListItem } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';

export function McpTokenRow({
  token,
  now,
  onRevoke,
}: {
  token: McpTokenListItem;
  now: number;
  onRevoke: () => void;
}) {
  const status =
    token.revokedAt !== null
      ? 'revoked'
      : new Date(token.expiresAt).getTime() <= now
        ? 'expired'
        : 'active';
  return (
    <article className="mcp-token-row" aria-labelledby={`mcp-name-${token.id}`}>
      <div className="mcp-row-head">
        <div>
          <h3 id={`mcp-name-${token.id}`}>{token.name}</h3>
          <p className="mcp-small mcp-muted">
            {MCP_UI.createdBy} {token.creatorEmail ?? MCP_UI.unknownCreator}
          </p>
        </div>
        <span
          className={`mcp-badge ${status === 'active' ? 'mcp-active' : ''}`}
        >
          {MCP_UI[status]}
        </span>
      </div>
      <div className="mcp-scopes">
        {token.scopes.map((scope) => (
          <span className="mcp-badge" key={scope}>
            {MCP_SCOPE_COPY[scope].name}
          </span>
        ))}
      </div>
      <dl className="mcp-dates">
        <div>
          <dt>{MCP_UI.created}</dt>
          <dd>
            <time dateTime={token.createdAt}>
              {formatMcpTokenDate(token.createdAt)}
            </time>
          </dd>
        </div>
        <div>
          <dt>{MCP_UI.expires}</dt>
          <dd>
            <time dateTime={token.expiresAt}>
              {formatMcpTokenDate(token.expiresAt)}
            </time>
          </dd>
        </div>
        <div>
          <dt>{MCP_UI.used}</dt>
          <dd>
            {token.lastUsedAt === null ? (
              MCP_UI.never
            ) : (
              <time dateTime={token.lastUsedAt}>
                {formatMcpTokenDate(token.lastUsedAt, true)}
              </time>
            )}
          </dd>
        </div>
        {token.revokedAt === null ? null : (
          <div>
            <dt>{MCP_UI.revoked}</dt>
            <dd>
              <time dateTime={token.revokedAt}>
                {formatMcpTokenDate(token.revokedAt)}
              </time>
            </dd>
          </div>
        )}
      </dl>
      {status === 'active' ? (
        <Button
          id={`mcp-revoke-${token.id}`}
          variant="outline"
          className="mcp-action mcp-revoke"
          aria-label={MCP_UI.revokeLabel.replace('{name}', token.name)}
          onClick={onRevoke}
        >
          {MCP_UI.revoke}
        </Button>
      ) : (
        <p className="mcp-small mcp-muted mcp-inactive">
          {status === 'revoked'
            ? MCP_UI.inactiveRevoked
            : MCP_UI.inactiveExpired}
        </p>
      )}
    </article>
  );
}
