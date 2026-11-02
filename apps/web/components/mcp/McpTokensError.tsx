import { MCP_UI } from '../../lib/constants.ts';
import { Button } from '../ui/button.tsx';
import { McpNotice } from './McpNotice.tsx';

export function McpTokensError() {
  return (
    <div className="mcp-root">
      <McpNotice title={MCP_UI.errorTitle} body={MCP_UI.errorBody} error />
      <Button asChild variant="outline" className="mcp-action">
        <a href="?section=mcp">{MCP_UI.reload}</a>
      </Button>
    </div>
  );
}
