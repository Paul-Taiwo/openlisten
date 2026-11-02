'use client';

import { cn } from 'cn';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState } from 'react';

import { CHECKBOX_CLASS } from '../../lib/constants.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import {
  Dialog,
  DialogClose,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog.tsx';

export function FounderConfirmDialog({
  handle,
  onConfirm,
}: {
  handle: string;
  onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const bodyId = `founder-${handle}-body`;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setChecked(false);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="h-9 text-xs dark:border-line dark:bg-surface dark:hover:bg-accent"
        >
          Confirm founder handle
        </Button>
      </DialogTrigger>
      <DialogPortal>
        <DialogOverlay className="bg-(--overlay)" />
        <DialogPrimitive.Content
          aria-describedby={bodyId}
          className="app-dialog fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-(--width-dialog) -translate-1/2 rounded-xl bg-paper p-6 shadow-lg outline-none dark:bg-surface"
        >
          <div className="mb-5 flex items-center justify-between gap-4">
            <DialogTitle className="text-lg font-semibold">
              Confirm the founder handle
            </DialogTitle>
            <DialogClose asChild>
              <Button
                type="button"
                variant="ghost"
                aria-label="Close"
                className="h-[34px] w-8 max-sm:size-11"
              >
                <Icon name="x" />
              </Button>
            </DialogClose>
          </div>
          <p id={bodyId}>
            Enable this handle only if you know it belongs to the founder.
            Suggested handles can be wrong or belong to someone else.
          </p>
          <label className="mt-4 flex items-start gap-2">
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => {
                setChecked(event.target.checked);
              }}
              className={cn('mt-0.5', CHECKBOX_CLASS)}
            />
            I have checked that {handle} belongs to the product’s founder
          </label>
          <div className="mt-5 flex justify-end">
            <Button
              type="button"
              disabled={!checked}
              onClick={() => {
                onConfirm();
                setOpen(false);
              }}
              className="h-8 max-sm:h-11"
            >
              Enable handle
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
