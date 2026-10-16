'use client';

import { useEffect, useState } from 'react';

import {
  NETWORK_APPROVE_ID,
  NETWORK_COPY,
  NETWORK_LIST_ID,
  NETWORK_REMOVE_PREFIX,
} from '../../lib/constants.ts';
import { exceptionLine } from '../../lib/instance/exceptionLine.ts';
import { removalFocus } from '../../lib/instance/removalFocus.ts';
import type { NetworkData, NetworkView } from '../../lib/types.ts';
import { EmptyState } from '../EmptyState.tsx';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import { NetworkApprovalForm } from './NetworkApprovalForm.tsx';
import { NetworkRemoval } from './NetworkRemoval.tsx';

export function NetworkExceptions({ data }: { data: NetworkData }) {
  const [view, setView] = useState<NetworkView>({ kind: 'list' });
  const [message, setMessage] = useState<string | null>(null);
  const [returnTo, setReturnTo] = useState<string | null>(null);

  useEffect(() => {
    if (view.kind !== 'list' || returnTo === null) return;
    (
      document.getElementById(returnTo) ??
      document.getElementById(NETWORK_APPROVE_ID) ??
      document.getElementById(NETWORK_LIST_ID)
    )?.focus();
  }, [view, returnTo]);

  const back = () => {
    setView({ kind: 'list' });
  };
  if (view.kind === 'approve')
    return (
      <NetworkApprovalForm
        data={data}
        onDone={(text) => {
          setMessage(text);
          setReturnTo(NETWORK_APPROVE_ID);
          back();
        }}
        onCancel={back}
      />
    );
  const chosen =
    view.kind === 'remove'
      ? data.exceptions.find((exception) => exception.id === view.id)
      : undefined;
  if (chosen !== undefined)
    return (
      <NetworkRemoval
        key={`${chosen.id}:${String(chosen.revision)}`}
        exception={chosen}
        onDone={(text) => {
          setMessage(text);
          setReturnTo(removalFocus(data.exceptions, chosen.id));
          back();
        }}
        onCancel={back}
      />
    );
  const approve = data.workspaces.some((workspace) => workspace.active) ? (
    <Button
      id={NETWORK_APPROVE_ID}
      type="button"
      variant="outline"
      className="h-9 max-sm:h-11"
      onClick={() => {
        setMessage(null);
        setReturnTo(NETWORK_APPROVE_ID);
        setView({ kind: 'approve' });
      }}
    >
      <Icon name="plus" />
      {NETWORK_COPY.start}
    </Button>
  ) : null;
  return (
    <div id={NETWORK_LIST_ID} tabIndex={-1} className="outline-none">
      <p role="status" className="sr-only">
        {message}
      </p>
      {message === null ? null : (
        <p className="mb-4 text-xs text-muted-foreground">{message}</p>
      )}
      {data.exceptions.length === 0 ? (
        <EmptyState
          title={NETWORK_COPY.emptyTitle}
          body={NETWORK_COPY.emptyBody}
          action={approve}
        />
      ) : (
        <>
          {data.exceptions.map((exception) => (
            <div key={exception.id} className="setting-row">
              <div className="min-w-0">
                <b>
                  {exception.workspaceName} · {exception.label}
                </b>
                <p className="setting-detail break-words">
                  {exceptionLine(exception)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {exception.scheme === 'http' ? (
                  <span className="tag">{NETWORK_COPY.unencrypted}</span>
                ) : null}
                <Button
                  id={`${NETWORK_REMOVE_PREFIX}${exception.id}`}
                  type="button"
                  variant="outline"
                  className="network-action"
                  aria-label={`Remove ${exception.workspaceName} · ${exception.label}`}
                  onClick={() => {
                    setMessage(null);
                    setReturnTo(`${NETWORK_REMOVE_PREFIX}${exception.id}`);
                    setView({ kind: 'remove', id: exception.id });
                  }}
                >
                  {NETWORK_COPY.removeRow}
                </Button>
              </div>
            </div>
          ))}
          <div className="mt-5">{approve}</div>
          <p className="mt-3 text-xs text-muted-foreground">
            {NETWORK_COPY.footnote}
          </p>
        </>
      )}
    </div>
  );
}
