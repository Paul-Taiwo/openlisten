'use client';

import { DropdownMenu } from 'radix-ui';
import type { ReactNode } from 'react';

import type { FilterOption } from '../lib/types.ts';
import { Icon } from './Icon.tsx';

export function ChoiceMenu({
  title,
  value,
  options,
  onChange,
  open,
  onOpenChange,
  align = 'end',
  onEscape,
  onCloseFocus,
  children,
}: {
  title: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  align?: 'start' | 'end';
  onEscape?: () => void;
  onCloseFocus?: () => void;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={6}
          onEscapeKeyDown={onEscape}
          onCloseAutoFocus={
            onCloseFocus === undefined
              ? undefined
              : (event) => {
                  event.preventDefault();
                  onCloseFocus();
                }
          }
          className="z-50 max-h-(--radix-dropdown-menu-content-available-height) w-(--width-menu) overflow-y-auto rounded-lg bg-surface p-2 text-sm text-ink shadow-sm outline-none dark:border"
        >
          <DropdownMenu.Label className="px-3 py-2 text-xs text-muted-foreground">
            {title}
          </DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
            {options.map((option) => (
              <DropdownMenu.RadioItem
                key={option.value}
                value={option.value}
                className="flex cursor-default items-center justify-between gap-5 rounded-sm px-3 py-2 text-xs outline-none select-none data-highlighted:bg-fill data-[state=checked]:text-brand"
              >
                {option.name}
                <DropdownMenu.ItemIndicator>
                  <Icon name="check" className="size-3" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
