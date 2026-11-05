'use client';

import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState, useTransition } from 'react';

import { deleteAccountAction } from '../../lib/accounts/actions/deleteAccountAction.ts';
import { deleteMessage } from '../../lib/accounts/deleteMessage.ts';
import { deleteProjectAction } from '../../lib/projects/actions/deleteProjectAction.ts';
import {
  DELETE_COPY,
  HOME_PATH,
  LOGIN_PATH,
  PASSWORD_CONFIRM_COPY,
} from '../../lib/constants.ts';
import type { DeleteTarget } from '../../lib/types.ts';
import { deleteWorkspaceAction } from '../../lib/workspaces/actions/deleteWorkspaceAction.ts';
import { Button } from '../ui/button.tsx';
import {
  Dialog,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '../ui/dialog.tsx';
import { Input } from '../ui/input.tsx';
import { Label } from '../ui/label.tsx';

export function DeleteDialog({ target }: { target: DeleteTarget }) {
  const copy =
    target.kind === 'project'
      ? DELETE_COPY[target.variant]
      : DELETE_COPY[target.kind];
  const confirmName =
    target.kind === 'workspace' ||
    (target.kind === 'project' && target.variant === 'project')
      ? target.name
      : null;
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    startTransition(async () => {
      const outcome =
        target.kind === 'workspace'
          ? await deleteWorkspaceAction(target.workspaceId, {
              password,
              confirmName: name,
            })
          : target.kind === 'project'
            ? await deleteProjectAction(target.projectId, {
                password,
                confirmName: confirmName === null ? null : name,
              })
            : await deleteAccountAction({ password });
      const message = deleteMessage({
        ...outcome,
        project: target.kind === 'project',
      });
      if (message === null) {
        window.location.assign(
          target.kind === 'account' ? LOGIN_PATH : HOME_PATH,
        );
        return;
      }
      setError(message);
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setPassword('');
          setName('');
          setError(null);
        }
      }}
    >
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setOpen(true);
        }}
        className="account-action text-danger"
      >
        {copy.action}
      </Button>
      <DialogPortal>
        <DialogOverlay className="bg-(--overlay)" />
        <DialogPrimitive.Content
          aria-describedby="delete-consequence"
          className="app-dialog fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-(--width-dialog) -translate-1/2 rounded-xl bg-paper p-6 shadow-lg outline-none dark:bg-surface"
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <DialogTitle className="text-lg font-semibold">
              {copy.title}
            </DialogTitle>
            <p id="delete-consequence" className="mt-2 text-muted-foreground">
              {copy.body}
            </p>
            {confirmName !== null ? (
              <div className="mt-5 grid gap-[7px]">
                <Label
                  htmlFor="delete-name"
                  className="leading-normal font-medium"
                >
                  {target.kind === 'workspace'
                    ? DELETE_COPY.workspace.nameLabel
                    : DELETE_COPY.project.nameLabel}
                </Label>
                <Input
                  id="delete-name"
                  required
                  autoComplete="off"
                  placeholder={confirmName}
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                  }}
                  className="account-input"
                />
              </div>
            ) : null}
            <div className="mt-5 grid gap-[7px]">
              <Label
                htmlFor="delete-password"
                className="leading-normal font-medium"
              >
                {PASSWORD_CONFIRM_COPY.label}
              </Label>
              <Input
                id="delete-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
                className="account-input"
              />
            </div>
            {error === null ? null : (
              <p role="alert" className="mt-4 text-sm text-danger">
                {error}
              </p>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                }}
                className="h-8 max-sm:h-11"
              >
                {DELETE_COPY.cancel}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={
                  pending || (confirmName !== null && name !== confirmName)
                }
                className="h-8 max-sm:h-11"
              >
                {pending ? DELETE_COPY.pending : copy.action}
              </Button>
            </div>
          </form>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
