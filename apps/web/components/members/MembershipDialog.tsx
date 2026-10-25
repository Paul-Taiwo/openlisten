'use client';

import { useState, useTransition, useRef, type RefObject } from 'react';
import { useRouter } from 'next/navigation';

import {
  MEMBERSHIP_PROBLEMS,
  MEMBERSHIP_BUTTONS,
  REMOVED_TOAST,
  SAVED_TOAST,
  SELECT_CLASS,
} from '../../lib/constants.ts';
import { membershipCopy } from '../../lib/members/membershipCopy.ts';
import { changeMembershipAction } from '../../lib/members/changeMembershipAction.ts';
import type { MembershipTarget, MembershipOutcome } from '../../lib/types.ts';
import { useToast } from '../toast/useToast.ts';
import { Button } from '../ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog.tsx';
import { Input } from '../ui/input.tsx';
import { Label } from '../ui/label.tsx';

export function MembershipDialog({
  invitationDays,
  target,
  workspaceId,
  workspaceName,
  onClose,
  onInvited,
  trigger,
}: {
  invitationDays: number;
  target: MembershipTarget | null;
  workspaceId: string;
  workspaceName: string;
  onClose: () => void;
  onInvited?: (
    invite: Extract<MembershipOutcome, { status: 'invited' }>,
  ) => void;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  const router = useRouter();
  const toast = useToast();
  const cancel = useRef<HTMLButtonElement | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const copy = membershipCopy(target, workspaceName, invitationDays);
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !pending) {
          setProblem(null);
          onClose();
        }
      }}
    >
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto bg-paper dark:bg-surface"
        aria-describedby="membership-description"
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (pending) event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          trigger.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="break-words">{copy.title}</DialogTitle>
        </DialogHeader>
        {target === null ? null : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (pending) return;
              const form = new FormData(event.currentTarget);
              setProblem(null);
              startTransition(async () => {
                const outcome = await changeMembershipAction({
                  ...target,
                  workspaceId,
                  password: form.get('password'),
                  ...(target.kind === 'invite'
                    ? { email: form.get('email'), role: form.get('role') }
                    : target.kind === 'role'
                      ? { role: form.get('role') }
                      : {}),
                }).catch(() => ({ status: 'failed' as const }));
                if (outcome.status === 'invited') {
                  onInvited?.(outcome);
                  onClose();
                  router.refresh();
                  return;
                }
                if (outcome.status !== 'ok') {
                  setProblem(MEMBERSHIP_PROBLEMS[outcome.status]);
                  return;
                }
                const moved =
                  target.kind === 'transfer' || target.kind === 'leave';
                onClose();
                toast(
                  target.kind === 'remove' || target.kind === 'revoke'
                    ? REMOVED_TOAST
                    : SAVED_TOAST,
                  'success',
                );
                if (moved) router.replace('/account');
                router.refresh();
              });
            }}
            aria-busy={pending}
          >
            <p
              id="membership-description"
              className="mb-5 text-muted-foreground"
            >
              {copy.description}
            </p>
            <fieldset disabled={pending} className="grid gap-4">
              {target.kind === 'invite' ? (
                <div className="grid gap-2">
                  <Label htmlFor="member-email">Email</Label>
                  <Input
                    id="member-email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    className="account-input"
                  />
                </div>
              ) : null}
              {target.kind === 'invite' || target.kind === 'role' ? (
                <div className="grid gap-2">
                  <Label htmlFor="member-role">Role</Label>
                  <select
                    id="member-role"
                    name="role"
                    defaultValue={
                      target.kind === 'role' && target.role === 'admin'
                        ? 'admin'
                        : 'member'
                    }
                    className={SELECT_CLASS}
                  >
                    <option value="member">Member</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
              ) : null}
              <div className="grid gap-2">
                <Label htmlFor="member-password">Your password</Label>
                <Input
                  id="member-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  className="account-input"
                />
                <p className="field-help">Confirms this change.</p>
              </div>
            </fieldset>
            {problem === null ? null : (
              <p role="alert" className="mt-4 text-danger">
                {problem}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <Button
                ref={cancel}
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setProblem(null);
                  onClose();
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={pending}
                className="account-action"
              >
                {pending ? 'Saving…' : MEMBERSHIP_BUTTONS[target.kind]}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
