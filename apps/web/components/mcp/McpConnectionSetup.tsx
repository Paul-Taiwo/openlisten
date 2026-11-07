'use client';

import { useState } from 'react';
import { Tabs } from 'radix-ui';

import { MCP_STDIO_CONFIG, MCP_UI } from '../../lib/constants.ts';
import { Button } from '../ui/button.tsx';

export function McpConnectionSetup({
  workspaceName,
  mcpUrl,
  onBack,
}: {
  workspaceName: string;
  mcpUrl: string | null;
  onBack: () => void;
}) {
  const [transport, setTransport] = useState(
    mcpUrl === null ? 'stdio' : 'http',
  );
  return (
    <>
      <h2 tabIndex={-1}>{MCP_UI.setupTitle}</h2>
      <p className="mcp-muted">
        {MCP_UI.setupLead.replace('{workspace}', workspaceName)}
      </p>
      <Tabs.Root value={transport} onValueChange={setTransport}>
        <Tabs.List className="mcp-tabs" aria-label={MCP_UI.connectionType}>
          <Tabs.Trigger value="stdio">{MCP_UI.local}</Tabs.Trigger>
          <Tabs.Trigger value="http">{MCP_UI.http}</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="stdio">
          <h3>{MCP_UI.localTitle}</h3>
          <ol className="mcp-steps">
            <li>{MCP_UI.localFile}</li>
            <li>{MCP_UI.localConfig}</li>
          </ol>
          <pre className="mcp-code">
            <code>{MCP_STDIO_CONFIG}</code>
          </pre>
          <p className="mcp-small mcp-muted">{MCP_UI.localHelp}</p>
        </Tabs.Content>
        <Tabs.Content value="http">
          <h3>{MCP_UI.httpTitle}</h3>
          <ol className="mcp-steps">
            {mcpUrl === null ? (
              <li>{MCP_UI.httpAddress}</li>
            ) : (
              <li>
                {MCP_UI.httpAddressKnown}
                <pre className="mcp-code">
                  <code>{mcpUrl}</code>
                </pre>
              </li>
            )}
            <li>{MCP_UI.httpHeader}</li>
          </ol>
          <p className="mcp-small mcp-muted">{MCP_UI.httpHelp}</p>
        </Tabs.Content>
      </Tabs.Root>
      <div className="mcp-actions">
        <Button variant="outline" className="mcp-action" onClick={onBack}>
          {MCP_UI.back}
        </Button>
      </div>
    </>
  );
}
