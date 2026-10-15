'use client';

import { cn } from 'cn';
import Link from 'next/link';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState, type ReactNode } from 'react';

import { logout } from '../../app/login/logout.ts';
import { ACCOUNT_PATH } from '../../lib/constants.ts';
import { toggleTheme } from '../../lib/theme/toggleTheme.ts';
import type { Theme } from '../../lib/types.ts';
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
import { NavLinks } from './NavLinks.tsx';

const ROW =
  'flex h-9 w-full items-center rounded-md px-3 py-2 text-nav-muted hover:bg-hover';

export function MobileMenu({
  theme,
  suggestionCount,
  trigger,
}: {
  theme: Theme;
  suggestionCount: number;
  trigger: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogPortal>
        <DialogOverlay className="bg-(--overlay)" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className={cn(
            'fixed z-50 bg-paper p-4 shadow-lg outline-none',
            'inset-x-0 bottom-0 rounded-t-xl pb-[calc(var(--space-5)+env(safe-area-inset-bottom))]',
            'sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-(--width-dialog) sm:-translate-1/2 sm:rounded-xl sm:p-6',
          )}
        >
          <div className="mb-[18px] flex items-center justify-between gap-4">
            <DialogTitle className="text-lg font-semibold">
              Openlisten
            </DialogTitle>
            <DialogClose asChild>
              <Button
                variant="ghost"
                aria-label="Close menu"
                className="h-[34px] w-8"
              >
                <Icon name="x" />
              </Button>
            </DialogClose>
          </div>
          <nav aria-label="Main" className="grid gap-[5px]">
            <NavLinks
              variant="drawer"
              suggestionCount={suggestionCount}
              onNavigate={() => {
                setOpen(false);
              }}
            />
            <Link
              href={ACCOUNT_PATH}
              className={ROW}
              onClick={() => {
                setOpen(false);
              }}
            >
              Account
            </Link>
            <form
              action={toggleTheme}
              onSubmit={() => {
                setOpen(false);
              }}
            >
              <button type="submit" className={ROW}>
                {theme === 'dark'
                  ? 'Switch to light theme'
                  : 'Switch to dark theme'}
              </button>
            </form>
            <form action={logout}>
              <button type="submit" className={ROW}>
                Sign out
              </button>
            </form>
          </nav>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
