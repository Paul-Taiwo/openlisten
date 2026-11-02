'use client';

import { Dialog as DialogPrimitive } from 'radix-ui';
import { useEffect, useRef } from 'react';

import { PASSWORD_CONFIRM_COPY } from '../../lib/constants.ts';
import type { PasswordConfirmState } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import {
  Dialog,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '../ui/dialog.tsx';
import { Input } from '../ui/input.tsx';
import { Label } from '../ui/label.tsx';

export function PasswordConfirmDialog({
  state,
}: {
  state: PasswordConfirmState;
}) {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state.wrong) input.current?.select();
  }, [state.wrong]);

  return (
    <Dialog
      open={state.open}
      onOpenChange={(next) => {
        if (!next) state.cancel();
      }}
    >
      <DialogPortal>
        <DialogOverlay className="bg-(--overlay)" />
        <DialogPrimitive.Content
          aria-describedby="password-confirm-reason"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            state.restoreFocus();
          }}
          className="app-dialog fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-(--width-dialog) -translate-1/2 rounded-xl bg-paper p-6 shadow-lg outline-none dark:bg-surface"
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              state.submit();
            }}
          >
            <DialogTitle className="text-lg font-semibold">
              {PASSWORD_CONFIRM_COPY.title}
            </DialogTitle>
            <p
              id="password-confirm-reason"
              className="mt-2 text-muted-foreground"
            >
              {state.reason}
            </p>
            <div className="mt-5 grid gap-[7px]">
              <Label
                htmlFor="password-confirm"
                className="leading-normal font-medium"
              >
                {PASSWORD_CONFIRM_COPY.label}
              </Label>
              <Input
                ref={input}
                id="password-confirm"
                type="password"
                autoComplete="current-password"
                required
                autoFocus
                value={state.password}
                aria-invalid={state.wrong}
                aria-describedby={
                  state.wrong ? 'password-confirm-wrong' : undefined
                }
                onChange={(event) => {
                  state.setPassword(event.target.value);
                }}
                className="account-input"
              />
              {state.wrong ? (
                <p
                  id="password-confirm-wrong"
                  role="alert"
                  className="text-xs text-danger"
                >
                  {PASSWORD_CONFIRM_COPY.wrong}
                </p>
              ) : null}
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={state.cancel}
                className="h-8 max-sm:h-11"
              >
                {PASSWORD_CONFIRM_COPY.cancel}
              </Button>
              <Button
                type="submit"
                disabled={state.pending}
                className="h-8 max-sm:h-11"
              >
                {state.pending ? PASSWORD_CONFIRM_COPY.pending : state.action}
              </Button>
            </div>
          </form>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
