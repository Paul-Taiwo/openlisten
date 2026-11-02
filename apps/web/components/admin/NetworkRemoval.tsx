'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';

import { NETWORK_COPY, NETWORK_PROBLEMS } from '../../lib/constants.ts';
import { exceptionLine } from '../../lib/admin/exceptionLine.ts';
import { networkProblem } from '../../lib/admin/networkProblem.ts';
import { removeNetworkExceptionAction } from '../../lib/admin/removeNetworkExceptionAction.ts';
import type { NetworkExceptionRow, NetworkOutcome } from '../../lib/types.ts';
import { ReadFacts } from '../settings/ReadFacts.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { useToast } from '../toast/useToast.ts';
import { Button } from '../ui/button.tsx';

export function NetworkRemoval({
  exception,
  onDone,
  onCancel,
}: {
  exception: NetworkExceptionRow;
  onDone: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [outcome, setOutcome] = useState<NetworkOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const passwordRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (outcome?.status === 'password') passwordRef.current?.focus();
  }, [outcome]);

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
          const problem = networkProblem(result, NETWORK_COPY.removeConflict);
          if (problem !== null)
            toast(
              `${NETWORK_COPY.notRemoved}. ${problem}`,
              'error',
              result.status === 'conflict' || result.status === 'missing'
                ? {
                    action: {
                      label: NETWORK_COPY.reload,
                      onClick: () => {
                        setOutcome(null);
                        router.refresh();
                      },
                    },
                  }
                : {},
            );
          if (result.status !== 'ok') return;
          setPassword('');
          toast(NETWORK_COPY.removed, 'success');
          onDone();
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
