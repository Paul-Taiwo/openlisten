'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';

import { NETWORK_COPY, NETWORK_PROBLEMS } from '../../lib/constants.ts';
import { exceptionLine } from '../../lib/instance/exceptionLine.ts';
import { networkProblem } from '../../lib/instance/networkProblem.ts';
import { removeNetworkExceptionAction } from '../../lib/instance/removeNetworkExceptionAction.ts';
import type { NetworkExceptionRow, NetworkOutcome } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { ReadFacts } from '../settings/ReadFacts.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { Button } from '../ui/button.tsx';

export function NetworkRemoval({
  exception,
  onDone,
  onCancel,
}: {
  exception: NetworkExceptionRow;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [outcome, setOutcome] = useState<NetworkOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const alertRef = useRef<HTMLDivElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (outcome === null || outcome.status === 'ok') return;
    if (outcome.status === 'password') passwordRef.current?.focus();
    else alertRef.current?.focus();
  }, [outcome]);

  const problem = networkProblem(outcome, NETWORK_COPY.removeConflict);
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        startTransition(async () => {
          const result = await removeNetworkExceptionAction(
            {
              workspaceId: exception.workspaceId,
              revision: exception.revision,
              id: exception.id,
            },
            password,
          ).catch((): NetworkOutcome => ({ status: 'failed' }));
          setOutcome(result);
          if (result.status !== 'ok') return;
          setPassword('');
          onDone(NETWORK_COPY.removed);
          router.refresh();
        });
      }}
      className="settings-section network-form"
    >
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="settings-heading outline-none"
      >
        {NETWORK_COPY.removeTitle}
      </h2>
      <p className="settings-lead">
        {exception.workspaceName}’s {NETWORK_COPY.removeBody}
      </p>
      {problem === null ? null : (
        <div
          ref={alertRef}
          tabIndex={-1}
          role="alert"
          className="network-alert"
        >
          <Icon name="warning" className="shrink-0 text-danger" />
          <div className="min-w-0 grow">
            <b className="text-danger">{NETWORK_COPY.notRemoved}</b>
            <p className="mt-1 text-muted-foreground">{problem}</p>
          </div>
          {outcome?.status === 'conflict' || outcome?.status === 'missing' ? (
            <Button
              type="button"
              variant="outline"
              className="network-action"
              onClick={() => {
                setOutcome(null);
                router.refresh();
              }}
            >
              {NETWORK_COPY.reload}
            </Button>
          ) : null}
        </div>
      )}
      <ReadFacts
        rows={[
          ['Workspace', exception.workspaceName],
          ['Service', exception.label],
          ['Destination', exceptionLine(exception)],
        ]}
      />
      <div className="mt-6 sm:max-w-sm">
        <SetupField
          ref={passwordRef}
          id="network-remove-password"
          label={NETWORK_COPY.password}
          help={
            outcome?.status === 'password'
              ? `${NETWORK_PROBLEMS.password} ${NETWORK_COPY.passwordWait}`
              : NETWORK_COPY.removePassword
          }
          type="password"
          autoComplete="current-password"
          aria-invalid={outcome?.status === 'password'}
          disabled={pending}
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
      </div>
      <div className="mt-[25px] flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          variant="outline"
          disabled={pending}
          className="network-action px-[17px] text-danger"
        >
          {pending ? NETWORK_COPY.removing : NETWORK_COPY.remove}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          className="network-action"
          onClick={onCancel}
        >
          {NETWORK_COPY.cancel}
        </Button>
      </div>
    </form>
  );
}
