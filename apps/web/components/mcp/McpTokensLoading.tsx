import { MCP_UI } from '../../lib/constants.ts';

export function McpTokensLoading() {
  return (
    <div className="mcp-root" role="status" aria-busy="true">
      <p className="mcp-muted">{MCP_UI.loading}</p>
      <div className="mcp-loading" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
