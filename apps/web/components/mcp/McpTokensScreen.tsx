'use client';

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { MCP_CLOCK_INTERVAL_MS, MCP_UI } from '../../lib/constants.ts';
import type {
  McpScreenProps,
  McpScreenView,
  McpTokenIssueActionOutcome,
  McpTokenListItem,
  McpTokenRevokeActionOutcome,
} from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import { McpConnectionSetup } from './McpConnectionSetup.tsx';
import { McpCreateForm } from './McpCreateForm.tsx';
import { McpNotice } from './McpNotice.tsx';
import { McpRevokeView } from './McpRevokeView.tsx';
import { McpTokenRow } from './McpTokenRow.tsx';
import { McpTokenShown } from './McpTokenShown.tsx';

export function McpTokensScreen({
  data,
  workspaceName,
  creatorEmail,
  now: initialNow,
  issueAction,
  revokeAction,
}: McpScreenProps) {
  const [view, setView] = useState<McpScreenView>('list');
  const [tokens, setTokens] = useState(data.tokens);
  const [now, setNow] = useState(initialNow);
  const [issued, setIssued] = useState<Extract<
    McpTokenIssueActionOutcome,
    { status: 'issued' }
  > | null>(null);
  const [selected, setSelected] = useState<McpTokenListItem | null>(null);
  const [problem, setProblem] = useState<Exclude<
    McpTokenIssueActionOutcome['status'],
    'issued'
  > | null>(null);
  const [revokeProblem, setRevokeProblem] = useState<Exclude<
    McpTokenRevokeActionOutcome['status'],
    'ok'
  > | null>(null);
  const [notice, setNotice] = useState<'hidden' | 'revoked' | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const epoch = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const focusTarget = useRef<string | null>(null);
  const move = (next: McpScreenView, target?: string) => {
    if (next !== 'revoke' && next !== 'shown') setIssued(null);
    setProblem(null);
    setRevokeProblem(null);
    setNotice(null);
    focusTarget.current = target ?? 'h2';
    setView(next);
  };
  useEffect(() => {
    if (focusTarget.current !== null) {
      root.current?.querySelector<HTMLElement>(focusTarget.current)?.focus();
      focusTarget.current = null;
    }
  }, [view]);
  useEffect(() => {
    if (
      (problem !== null && problem !== 'password') ||
      revokeProblem !== null
    ) {
      root.current?.querySelector<HTMLElement>('[role="alert"]')?.focus();
    }
  }, [problem, revokeProblem]);
  useEffect(() => {
    const clear = () => {
      epoch.current += 1;
      flushSync(() => {
        setIssued(null);
        setView('list');
        setPending(false);
      });
      busy.current = false;
    };
    const interval = setInterval(() => {
      setNow(Date.now());
    }, MCP_CLOCK_INTERVAL_MS);
    window.addEventListener('pagehide', clear);
    window.addEventListener('pageshow', clear);
    return () => {
      epoch.current += 1;
      clearInterval(interval);
      window.removeEventListener('pagehide', clear);
      window.removeEventListener('pageshow', clear);
    };
  }, []);
  const issue: NonNullable<
    Parameters<typeof McpCreateForm>[0]['onSubmit']
  > = async (grant, password) => {
    if (busy.current || !data.issuanceEnabled) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const version = epoch.current;
    const result = await issueAction(data.workspaceId, grant, password).catch(
      (): McpTokenIssueActionOutcome => ({ status: 'failed' }),
    );
    if (epoch.current !== version) return;
    busy.current = false;
    setPending(false);
    if (result.status !== 'issued') {
      setProblem(result.status);
      return;
    }
    setTokens((current) => [{ ...result.metadata, creatorEmail }, ...current]);
    setIssued(result);
    focusTarget.current = 'h2';
    setView('shown');
  };
  const revoke = async () => {
    if (busy.current || selected === null) return;
    busy.current = true;
    setPending(true);
    setRevokeProblem(null);
    const version = epoch.current;
    const result = await revokeAction(data.workspaceId, {
      tokenId: selected.id,
    }).catch((): McpTokenRevokeActionOutcome => ({ status: 'failed' }));
    if (epoch.current !== version) return;
    busy.current = false;
    setPending(false);
    if (result.status !== 'ok') {
      setRevokeProblem(result.status);
      return;
    }
    setTokens((current) =>
      current.map((token) =>
        token.id === selected.id
          ? { ...token, revokedAt: new Date().toISOString() }
          : token,
      ),
    );
    move('list', '#mcp-token-list');
    setNotice('revoked');
    setSelected(null);
  };
  return (
    <div ref={root} className="mcp-root" aria-busy={pending}>
      {view === 'create' ? (
        <McpCreateForm
          data={data}
          workspaceName={workspaceName}
          pending={pending}
          problem={problem}
          onSubmit={issue}
          onCancel={() => {
            move('list', '#mcp-create');
          }}
        />
      ) : view === 'shown' && issued !== null ? (
        <McpTokenShown
          key={issued.metadata.id}
          token={issued.token}
          metadata={issued.metadata}
          workspaceName={workspaceName}
          creatorEmail={creatorEmail}
          onSaved={() => {
            move('list', '#mcp-token-list');
            setNotice('hidden');
          }}
          onRevoke={() => {
            setSelected({ ...issued.metadata, creatorEmail });
            move('revoke');
          }}
        />
      ) : view === 'revoke' && selected !== null ? (
        <McpRevokeView
          token={selected}
          workspaceName={workspaceName}
          pending={pending}
          problem={revokeProblem}
          onRevoke={() => {
            void revoke();
          }}
          onCancel={() => {
            if (issued !== null && issued.metadata.id === selected.id) {
              move('shown');
            } else {
              move('list', `#mcp-revoke-${selected.id}`);
            }
          }}
        />
      ) : view === 'setup' ? (
        <McpConnectionSetup
          workspaceName={workspaceName}
          onBack={() => {
            move('list', '#mcp-setup');
          }}
        />
      ) : (
        <>
          <p>{MCP_UI.lead.replace('{workspace}', workspaceName)}</p>
          <p className="mcp-small mcp-muted mcp-lead">{MCP_UI.roleHelp}</p>
          {data.issuanceEnabled ? null : (
            <McpNotice title={MCP_UI.gateTitle} body={MCP_UI.gateBody} />
          )}
          {notice === null ? null : (
            <McpNotice
              title={
                notice === 'hidden' ? MCP_UI.hiddenTitle : MCP_UI.revokedTitle
              }
              body={
                notice === 'hidden' ? MCP_UI.hiddenBody : MCP_UI.revokedBody
              }
            />
          )}
          <div className="mcp-list-actions">
            <p className="mcp-small mcp-muted">
              {tokens.length === 0 ? MCP_UI.noTokens : MCP_UI.listHelp}
            </p>
            <div className="mcp-inline-actions">
              <Button
                id="mcp-setup"
                variant="outline"
                className="mcp-action"
                onClick={() => {
                  move('setup');
                }}
              >
                {MCP_UI.setup}
              </Button>
              {!data.issuanceEnabled || tokens.length === 0 ? null : (
                <Button
                  id="mcp-create"
                  className="mcp-action"
                  onClick={() => {
                    move('create');
                  }}
                >
                  {MCP_UI.create}
                </Button>
              )}
            </div>
          </div>
          {tokens.length === 0 ? (
            <div className="mcp-empty">
              <Icon name="key" className="size-7 text-muted-foreground" />
              <h2>{MCP_UI.emptyTitle}</h2>
              <p className="mcp-muted">
                {data.issuanceEnabled ? MCP_UI.emptyBody : MCP_UI.emptyGated}
              </p>
              {data.issuanceEnabled ? (
                <Button
                  id="mcp-create"
                  className="mcp-action"
                  onClick={() => {
                    move('create');
                  }}
                >
                  {MCP_UI.create}
                </Button>
              ) : null}
            </div>
          ) : (
            <div id="mcp-token-list" className="mcp-token-list" tabIndex={-1}>
              {tokens.map((token) => (
                <McpTokenRow
                  key={token.id}
                  token={token}
                  now={now}
                  onRevoke={() => {
                    setSelected(token);
                    move('revoke');
                  }}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
