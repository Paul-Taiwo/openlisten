'use client';

import { cn } from 'cn';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState } from 'react';

import {
  ANY_FILTER,
  FEED_STATUS_NAMES,
  FEED_STATUSES,
} from '../../lib/constants.ts';
import type {
  FeedParams,
  FilterOption,
  FilterOptions,
} from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import {
  Dialog,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog.tsx';

function Picker({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <span className="relative">
        <select
          id={id}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          className="h-9 w-full appearance-none rounded-md border border-field-line bg-fill px-3 pr-8 text-xs font-medium max-sm:h-11 max-sm:text-[length:var(--text-input-mobile)]"
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.name}
            </option>
          ))}
        </select>
        <Icon
          name="caret-down"
          className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2"
        />
      </span>
    </div>
  );
}

export function FilterSheet({
  params,
  options,
  onApply,
}: {
  params: FeedParams;
  options: FilterOptions;
  onApply: (changes: Record<string, string | null>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState(params.label ?? ANY_FILTER);
  const [source, setSource] = useState(params.source ?? ANY_FILTER);
  const [min, setMin] = useState(String(params.min));
  const [status, setStatus] = useState<string>(params.status);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setLabel(params.label ?? ANY_FILTER);
          setSource(params.source ?? ANY_FILTER);
          setMin(String(params.min));
          setStatus(params.status);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          aria-label="Filter mentions"
          className="size-8 p-2 max-sm:size-10"
        >
          <Icon name="funnel" />
        </Button>
      </DialogTrigger>
      <DialogPortal>
        <DialogOverlay className="bg-(--overlay)" />
        <DialogPrimitive.Content
          onOpenAutoFocus={(event) => {
            event.preventDefault();
          }}
          className={cn(
            'fixed z-50 grid gap-5 bg-paper p-6 shadow-lg outline-none',
            'inset-x-0 bottom-0 max-h-(--dialog-max-height) overflow-y-auto rounded-t-xl px-5 pb-[calc(24px+env(safe-area-inset-bottom))]',
            'sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-(--width-dialog) sm:-translate-1/2 sm:rounded-xl sm:p-6',
          )}
        >
          <div className="grid gap-2">
            <DialogTitle className="text-xl font-semibold">
              Filter mentions
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Choose source, intent, relevance and handled status.
            </DialogDescription>
          </div>
          <Picker
            id="filter-label"
            label="Label"
            value={label}
            options={options.label}
            onChange={setLabel}
          />
          <Picker
            id="filter-source"
            label="Source"
            value={source}
            options={options.source}
            onChange={setSource}
          />
          <Picker
            id="filter-relevance"
            label="Minimum relevance"
            value={min}
            options={options.relevance}
            onChange={setMin}
          />
          <Picker
            id="filter-status"
            label="Handled status"
            value={status}
            options={FEED_STATUSES.map((value) => ({
              value,
              name: FEED_STATUS_NAMES[value],
            }))}
            onChange={setStatus}
          />
          <div className="flex items-center justify-between gap-2">
            <Button
              variant="ghost"
              className="h-8 text-muted-foreground max-sm:h-11"
              onClick={() => {
                onApply({ label: null, source: null, min: null, status: null });
                setOpen(false);
              }}
            >
              Clear filters
            </Button>
            <Button
              className="h-8 max-sm:h-11"
              onClick={() => {
                onApply({
                  label: label === ANY_FILTER ? null : label,
                  source: source === ANY_FILTER ? null : source,
                  min: min === '0' ? null : min,
                  status: status === 'open' ? null : status,
                });
                setOpen(false);
              }}
            >
              Show mentions
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
