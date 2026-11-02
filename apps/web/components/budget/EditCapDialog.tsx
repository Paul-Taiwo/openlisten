'use client';

import type { BudgetProvider } from '@openlisten/core';
import { useRouter } from 'next/navigation';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState, useTransition } from 'react';

import { editCapAction } from '../../lib/budget/actions/editCapAction.ts';
import {
  BUDGET_NAMES,
  CAP_ABOVE_LIMIT,
  CHECKBOX_CLASS,
  LOGIN_WINDOW_MINUTES,
  SAVED_TOAST,
  USD_COLUMN_MAX,
} from '../../lib/constants.ts';
import type { CapEditProblem } from '../../lib/types.ts';
import { formatCents } from '../../lib/format/formatCents.ts';
import { Icon } from '../Icon.tsx';
import { useToast } from '../toast/useToast.ts';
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
  requestedUsd,
  defaultCapUsd,
  custom,
  spentUsd,
}: {
  projectId: string;
  provider: BudgetProvider;
  capUsd: number;
  requestedUsd: number | null;
  defaultCapUsd: number;
  custom: boolean;
  spentUsd: number;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const baseline = requestedUsd ?? capUsd;
  const [value, setValue] = useState(String(baseline));
  const [password, setPassword] = useState('');
  const [useDefault, setUseDefault] = useState(false);
  const [problem, setProblem] = useState<CapEditProblem | null>(null);
  const [pending, startTransition] = useTransition();
  const name = BUDGET_NAMES[provider];
  const fieldId = `cap-${provider}`;
  const target = useDefault ? defaultCapUsd : Number(value);
  const untouched = !useDefault && target === baseline;
  const raising = (!untouched && target > capUsd) || problem === 'password';
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setValue(String(baseline));
        setPassword('');
        setUseDefault(false);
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
          className="app-dialog fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-(--width-dialog) -translate-1/2 rounded-xl bg-paper p-6 shadow-lg outline-none dark:bg-surface"
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              startTransition(async () => {
                const outcome = await editCapAction(
                  projectId,
                  provider,
                  useDefault ? null : Number(value),
                  raising ? password : null,
                ).catch(() => 'unsaved' as const);
                if (outcome !== 'ok') {
                  setProblem(outcome);
                  return;
                }
                setOpen(false);
                toast(SAVED_TOAST, 'success');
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
                max={USD_COLUMN_MAX}
                step="0.01"
                required
                disabled={useDefault}
                value={value}
                aria-invalid={problem === 'invalid'}
                onChange={(event) => {
                  setValue(event.target.value);
                }}
                className="account-input"
              />
              <p id={`${fieldId}-help`} className="field-help">
                USD. Now {formatCents(capUsd)},{' '}
                {custom ? 'custom' : 'the workspace default'}. Lowering below
                recorded spend pauses paid requests immediately.
              </p>
              {custom ? (
                <label className="mt-1 flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={useDefault}
                    onChange={(event) => {
                      setUseDefault(event.target.checked);
                    }}
                    className={CHECKBOX_CLASS}
                  />
                  Use the workspace default ({formatCents(defaultCapUsd)})
                </label>
              ) : null}
              {problem === 'invalid' ? (
                <p role="alert" className="text-xs text-danger">
                  Enter an amount from $0 to {formatCents(USD_COLUMN_MAX)}.
                </p>
              ) : null}
              {raising ? (
                <div className="mt-3 grid gap-[7px]">
                  <Label
                    htmlFor={`${fieldId}-password`}
                    className="leading-normal font-medium"
                  >
                    Your password
                  </Label>
                  <Input
                    id={`${fieldId}-password`}
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    aria-invalid={problem === 'password'}
                    onChange={(event) => {
                      setPassword(event.target.value);
                    }}
                    className="account-input"
                  />
                  <p className="text-xs text-muted-foreground">
                    Raising a cap needs your password.
                  </p>
                </div>
              ) : null}
              {problem === 'password' ? (
                <p role="alert" className="text-xs text-danger">
                  That password is wrong, or there were too many attempts. Wait{' '}
                  {String(LOGIN_WINDOW_MINUTES)} minutes and try again.
                </p>
              ) : null}
              {problem === 'limit' ? (
                <p role="alert" className="text-xs text-danger">
                  {CAP_ABOVE_LIMIT}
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
