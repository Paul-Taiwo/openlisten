'use client';

import { useEffect, useRef, useState } from 'react';

import { MCP_SCOPE_COPY, MCP_UI } from '../../lib/constants.ts';
import { formatMcpTokenDate } from '../../lib/mcp/formatMcpTokenDate.ts';
import type { McpTokenView } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';

export function McpTokenShown({
  token,
  metadata,
  workspaceName,
  creatorEmail,
  onSaved,
  onRevoke,
  copyToken = (value) => navigator.clipboard.writeText(value),
}: {
  token: string;
  metadata: McpTokenView;
  workspaceName: string;
  creatorEmail: string;
  onSaved: () => void;
  onRevoke: () => void;
  copyToken?: (value: string) => Promise<void>;
}) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>(
    'idle',
  );
  const field = useRef<HTMLTextAreaElement>(null);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const copy = async () => {
    try {
      await copyToken(token);
      if (active.current) setCopyState('copied');
    } catch {
      if (!active.current) return;
      setCopyState('failed');
      field.current?.focus();
      field.current?.select();
    }
  };
  return (
    <>
      <h2 tabIndex={-1}>{MCP_UI.shownTitle}</h2>
      <p className="mcp-muted">
        {MCP_UI.shownLead.replace('{workspace}', workspaceName)}
      </p>
      <dl className="mcp-facts">
        <div>
          <dt>{MCP_UI.name}</dt>
          <dd>{metadata.name}</dd>
        </div>
        <div>
          <dt>{MCP_UI.createdFor}</dt>
          <dd>{creatorEmail}</dd>
        </div>
        <div>
          <dt>{MCP_UI.access}</dt>
          <dd>
            {metadata.scopes
              .map((scope) => MCP_SCOPE_COPY[scope].name)
              .join(', ')}
          </dd>
        </div>
        <div>
          <dt>{MCP_UI.expires}</dt>
          <dd>{formatMcpTokenDate(metadata.expiresAt)}</dd>
        </div>
      </dl>
      <div className="mcp-secret-box">
        <label htmlFor="mcp-secret">{MCP_UI.token}</label>
        <textarea
          ref={field}
          id="mcp-secret"
          readOnly
          rows={3}
          spellCheck={false}
          autoComplete="off"
          value={token}
          aria-describedby="mcp-secret-help"
        />
        <div className="mcp-copy-row">
          <Button
            variant="outline"
            className="mcp-copy"
            onClick={() => {
              void copy();
            }}
          >
            <Icon name={copyState === 'copied' ? 'check' : 'copy'} />
            {copyState === 'copied' ? MCP_UI.copied : MCP_UI.copy}
          </Button>
          <span className="mcp-small text-brand" role="status">
            {copyState === 'copied'
              ? MCP_UI.copySuccess
              : copyState === 'failed'
                ? MCP_UI.copyFailure
                : ''}
          </span>
        </div>
        <p id="mcp-secret-help" className="mcp-small mcp-muted mcp-footnote">
          {MCP_UI.tokenHelp}
        </p>
      </div>
      <div className="mcp-actions">
        <Button className="mcp-action" onClick={onSaved}>
          {MCP_UI.saved}
        </Button>
        <Button
          variant="outline"
          className="mcp-action mcp-revoke"
          onClick={onRevoke}
        >
          {MCP_UI.revokeNew}
        </Button>
      </div>
    </>
  );
}
