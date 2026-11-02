'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

import { usePasswordConfirm } from '../../hooks/auth/usePasswordConfirm.ts';
import { NETWORK_COPY } from '../../lib/constants.ts';
import { exceptionLine } from '../../lib/admin/exceptionLine.ts';
import { networkProblem } from '../../lib/admin/networkProblem.ts';
import { removeNetworkExceptionAction } from '../../lib/admin/removeNetworkExceptionAction.ts';
import type { NetworkExceptionRow, NetworkOutcome } from '../../lib/types.ts';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { ReadFacts } from '../settings/ReadFacts.tsx';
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
  const passwordConfirm = usePasswordConfirm();
  const { pending } = passwordConfirm.dialog;
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          void passwordConfirm.run({
            askFirst: true,
            reason: NETWORK_COPY.removeReason,
            action: 'Remove',
            attempt: async (password) => {
              const result = await removeNetworkExceptionAction(
                {
                  workspaceId: exception.workspaceId,
                  revision: exception.revision,
                  id: exception.id,
                },
                password,
              ).catch((): NetworkOutcome => ({ status: 'failed' }));
              if (result.status === 'password') return 'password';
              const problem = networkProblem(
                result,
                NETWORK_COPY.removeConflict,
              );
              if (problem !== null)
                toast(
                  `${NETWORK_COPY.notRemoved}. ${problem}`,
                  'error',
                  result.status === 'conflict' || result.status === 'missing'
                    ? {
                        action: {
                          label: NETWORK_COPY.reload,
                          onClick: () => {
                            router.refresh();
                          },
                        },
                      }
                    : {},
                );
              if (result.status !== 'ok') return 'done';
              toast(NETWORK_COPY.removed, 'success');
              onDone();
              router.refresh();
              return 'done';
            },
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
      <PasswordConfirmDialog state={passwordConfirm.dialog} />
    </>
  );
}
