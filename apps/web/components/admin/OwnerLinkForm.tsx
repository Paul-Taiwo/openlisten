'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useOneTimeLink } from '../../hooks/admin/useOneTimeLink.ts';
import { usePasswordConfirm } from '../../hooks/auth/usePasswordConfirm.ts';
import { createWorkspaceAction } from '../../lib/admin/actions/createWorkspaceAction.ts';
import { reissueOwnerLinkAction } from '../../lib/admin/actions/reissueOwnerLinkAction.ts';
import { SETUP_PATH, WORKSPACE_CREATE_COPY } from '../../lib/constants.ts';
import type { OwnerLinkFormProps, OwnerLinkResult } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { useToast } from '../toast/useToast.ts';
import { Button } from '../ui/button.tsx';
import { OneTimeLink } from './OneTimeLink.tsx';

export function OwnerLinkForm({
  invitationDays,
  workspace,
}: OwnerLinkFormProps) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const passwordConfirm = usePasswordConfirm();
  const { pending } = passwordConfirm.dialog;
  const reveal = useOneTimeLink(passwordConfirm.dialog.cancel);
  const prefix =
    workspace === undefined ? 'workspace' : `owner-${workspace.id}`;

  const close = () => {
    setOpen(false);
    setName('');
    setOwnerEmail('');
  };

  if (reveal.link !== null)
    return (
      <div className="mt-5">
        <OneTimeLink
          title={WORKSPACE_CREATE_COPY.linkTitle}
          body={WORKSPACE_CREATE_COPY.linkBody(invitationDays)}
          link={reveal.link}
          copied={reveal.copied}
          onCopy={(select) => {
            reveal.copy(select);
          }}
          onDone={() => {
            reveal.done();
            router.refresh();
          }}
        />
      </div>
    );

  if (!open)
    return (
      <Button
        type="button"
        variant="outline"
        className="h-8 max-sm:h-11"
        onClick={() => {
          setOpen(true);
        }}
      >
        {workspace === undefined ? <Icon name="plus" /> : null}
        {workspace === undefined
          ? WORKSPACE_CREATE_COPY.open
          : WORKSPACE_CREATE_COPY.reissueOpen}
      </Button>
    );

  return (
    <>
      <form
        className="mt-5 grid gap-4 sm:max-w-sm"
        aria-label={
          workspace === undefined
            ? WORKSPACE_CREATE_COPY.open
            : WORKSPACE_CREATE_COPY.reissueTitle(workspace.name)
        }
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          void passwordConfirm.run({
            askFirst: true,
            reason:
              workspace === undefined
                ? WORKSPACE_CREATE_COPY.reason
                : WORKSPACE_CREATE_COPY.reissueReason,
            action: 'Create',
            attempt: async (password) => {
              const current = reveal.request();
              const result = await (
                workspace === undefined
                  ? createWorkspaceAction({ name }, password)
                  : reissueOwnerLinkAction(
                      { workspaceId: workspace.id, ownerEmail },
                      password,
                    )
              ).catch((): OwnerLinkResult => ({ status: 'failed' }));
              if (!current()) return 'done';
              if (result.status === 'password') return 'password';
              if (result.status === 'joined') {
                close();
                router.push(SETUP_PATH);
                return 'done';
              }
              if (result.status !== 'created') {
                toast(WORKSPACE_CREATE_COPY.problems[result.status], 'error');
                return 'done';
              }
              close();
              reveal.show(result.url);
              return 'done';
            },
          });
        }}
      >
        {workspace === undefined ? (
          <SetupField
            id={`${prefix}-name`}
            label={WORKSPACE_CREATE_COPY.name}
            help={WORKSPACE_CREATE_COPY.nameHelp}
            autoFocus
            required
            maxLength={80}
            disabled={pending}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        ) : (
          <SetupField
            id={`${prefix}-owner`}
            label={WORKSPACE_CREATE_COPY.owner}
            help={WORKSPACE_CREATE_COPY.reissueHelp}
            autoFocus
            type="email"
            autoComplete="off"
            required
            disabled={pending}
            value={ownerEmail}
            onChange={(event) => {
              setOwnerEmail(event.target.value);
            }}
          />
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending} className="h-8 max-sm:h-11">
            {pending
              ? WORKSPACE_CREATE_COPY.pending
              : workspace === undefined
                ? WORKSPACE_CREATE_COPY.submit
                : WORKSPACE_CREATE_COPY.reissueSubmit}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            className="h-8 max-sm:h-11"
            onClick={close}
          >
            {WORKSPACE_CREATE_COPY.cancel}
          </Button>
        </div>
      </form>
      <PasswordConfirmDialog state={passwordConfirm.dialog} />
    </>
  );
}
