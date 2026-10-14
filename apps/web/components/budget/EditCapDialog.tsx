'use client';

import type { BudgetProvider } from '@openlisten/core';
import { useRouter } from 'next/navigation';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState, useTransition } from 'react';

import { editCapAction } from '../../lib/budget/editCapAction.ts';
import { BUDGET_NAMES } from '../../lib/constants.ts';
import { formatCents } from '../../lib/format/formatCents.ts';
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
import { Input } from '../ui/input.tsx';
import { Label } from '../ui/label.tsx';

export function EditCapDialog({
  projectId,
  provider,
  capUsd,
  envCapUsd,
  spentUsd,
}: {
  projectId: string;
  provider: BudgetProvider;
  capUsd: number;
  envCapUsd: number;
  spentUsd: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(String(capUsd));
  const [problem, setProblem] = useState<'invalid' | 'unsaved' | null>(null);
  const [pending, startTransition] = useTransition();
  const name = BUDGET_NAMES[provider];
  const fieldId = `cap-${provider}`;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setValue(String(capUsd));
        setProblem(null);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          className="h-7 px-0 text-brand hover:bg-transparent"
        >
          Edit cap
        </Button>
      </DialogTrigger>
      <DialogPortal>
        <DialogOverlay className="bg-(--overlay)" />
        <DialogPrimitive.Content
          aria-describedby={`${fieldId}-help`}
          className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-(--width-dialog) -translate-1/2 rounded-xl bg-paper p-6 shadow-lg outline-none dark:bg-surface"
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              startTransition(async () => {
                const result = await editCapAction(
                  projectId,
                  provider,
                  Number(value),
                ).catch(() => null);
                if (result === null) {
                  setProblem('unsaved');
                  return;
                }
                if (!result.ok) {
                  setProblem('invalid');
                  return;
                }
                setOpen(false);
                router.refresh();
              });
            }}
          >
            <div className="mb-5 flex items-center justify-between gap-4">
              <DialogTitle className="text-lg font-semibold">
                Set {name} monthly cap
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
            <div className="grid gap-[7px]">
              <Label htmlFor={fieldId} className="leading-normal font-medium">
                Monthly cap
              </Label>
              <Input
                id={fieldId}
                type="number"
                inputMode="decimal"
                min="0"
                max={envCapUsd}
                step="0.01"
                required
                value={value}
                aria-invalid={problem === 'invalid'}
                onChange={(event) => {
                  setValue(event.target.value);
                }}
                className="h-[37.5px] bg-(--field-surface) px-3 max-sm:h-11 max-sm:text-[length:var(--text-input-mobile)] dark:bg-(--field-surface)"
              />
              <p
                id={`${fieldId}-help`}
                className="mt-1 text-xs text-muted-foreground"
              >
                USD, up to {formatCents(envCapUsd)} set in .env. Lowering below
                recorded spend pauses paid requests immediately.
              </p>
              {problem === 'invalid' ? (
                <p role="alert" className="text-xs text-danger">
                  Enter an amount from $0 to {formatCents(envCapUsd)}.
                </p>
              ) : null}
              {problem === 'unsaved' ? (
                <p role="alert" className="text-xs text-danger">
                  The cap was not saved. Check the connection and try again.
                </p>
              ) : null}
            </div>
            <p className="mt-3.5">
              Recorded {name} spend is {formatCents(spentUsd)}. Caps never erase
              spend already recorded.
            </p>
            <div className="mt-5 flex justify-end">
              <Button
                type="submit"
                disabled={pending}
                className="h-8 max-sm:h-11"
              >
                Save cap
              </Button>
            </div>
          </form>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
