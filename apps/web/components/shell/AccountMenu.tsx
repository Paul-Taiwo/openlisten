'use client';

import Link from 'next/link';
import { DropdownMenu } from 'radix-ui';

import { logout } from '../../app/login/logout.ts';
import { ACCOUNT_PATH, INSTANCE_PATH } from '../../lib/constants.ts';
import type { ShellIdentity } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';

export function AccountMenu({
  identity,
  role,
  compact = false,
}: {
  identity: ShellIdentity;
  role: string;
  compact?: boolean;
}) {
  const mark = (
    <span
      aria-hidden="true"
      className="grid size-7 shrink-0 place-items-center rounded-full bg-nav-current text-xs font-semibold text-brand"
    >
      {identity.email.slice(0, 1).toUpperCase()}
    </span>
  );
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        {compact ? (
          <button
            type="button"
            aria-label={`Account: ${identity.email}, ${role}`}
            className="grid size-10 place-items-center rounded-md hover:bg-hover"
          >
            {mark}
          </button>
        ) : (
          <button
            type="button"
            aria-label={`Account: ${identity.email}, ${role}`}
            className="flex min-h-11 min-w-0 grow items-center gap-2.5 rounded-md px-2 text-left hover:bg-hover"
          >
            {mark}
            <span className="grid min-w-0 grow">
              <span className="truncate text-xs">{identity.email}</span>
              <span className="text-xs text-muted-foreground">{role}</span>
            </span>
            <Icon name="caret-right" />
          </button>
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={compact ? 'end' : 'start'}
          side={compact ? 'bottom' : 'top'}
          sideOffset={6}
          className="z-50 w-(--width-menu) rounded-lg bg-surface p-2 text-sm text-ink shadow-sm outline-none dark:border"
        >
          <DropdownMenu.Item asChild className="account-menu-item">
            <Link href={ACCOUNT_PATH}>Account</Link>
          </DropdownMenu.Item>
          {identity.operator ? (
            <DropdownMenu.Item asChild className="account-menu-item">
              <Link href={INSTANCE_PATH}>Instance</Link>
            </DropdownMenu.Item>
          ) : null}
          <form action={logout}>
            <DropdownMenu.Item asChild className="account-menu-item">
              <button type="submit">Sign out</button>
            </DropdownMenu.Item>
          </form>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
