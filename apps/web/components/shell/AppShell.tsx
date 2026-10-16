import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  HOME_PATH,
  SETTINGS_UPGRADE_MEMBER,
  SETTINGS_UPGRADE_OPERATOR,
} from '../../lib/constants.ts';
import { currentTheme } from '../../lib/theme/currentTheme.ts';
import type { ShellData } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import { Wordmark } from '../Wordmark.tsx';
import { BottomTabs } from './BottomTabs.tsx';
import { MobileMenu } from './MobileMenu.tsx';
import { Sidebar } from './Sidebar.tsx';

export async function AppShell({
  shell,
  title,
  children,
}: {
  shell: ShellData;
  title: string;
  children: ReactNode;
}) {
  const theme = await currentTheme();
  const { workspace } = shell.identity;
  const scope = [
    ...(workspace === null ? [] : [workspace.name]),
    ...(shell.project === null ? [] : [shell.project.name]),
  ];
  return (
    <div className="flex min-h-dvh">
      <Sidebar shell={shell} />
      <div className="flex min-w-0 grow flex-col pb-(--mobile-nav-height) sm:pb-0">
        <header className="sticky top-0 z-30 flex h-(--header-height) shrink-0 items-center justify-between gap-3 border-b bg-paper px-4 sm:px-6">
          <span className="hidden text-xs text-muted-foreground wide:inline">
            {scope.map((name) => `${name} / `).join('')}
            <b>{title}</b>
          </span>
          <Link href={HOME_PATH} className="grid leading-tight wide:hidden">
            <Wordmark className="font-bold" />
            {scope.length === 0 ? null : (
              <span className="truncate text-xs text-muted-foreground">
                {scope.join(' · ')}
              </span>
            )}
          </Link>
          <div className="flex items-center gap-3">
            {shell.sourceCount === 0 ? null : (
              <span className="hidden items-center gap-[7px] text-xs text-muted-foreground sm:flex">
                <span className="size-1.5 rounded-full bg-brand" />
                Listening
              </span>
            )}
            <MobileMenu
              theme={theme}
              shell={shell}
              trigger={
                <Button
                  variant="ghost"
                  aria-label="Open menu"
                  className="h-[34px] w-8 max-sm:size-11 wide:hidden"
                >
                  <Icon name="list" />
                </Button>
              }
            />
          </div>
        </header>
        {shell.upgrade === null ? null : (
          <p
            role="status"
            className="flex items-center gap-2 border-b bg-fill px-4 py-2.5 text-sm sm:px-6"
          >
            <Icon name="warning" className="shrink-0 text-(--warning)" />
            {shell.upgrade === 'operator'
              ? SETTINGS_UPGRADE_OPERATOR
              : SETTINGS_UPGRADE_MEMBER}
          </p>
        )}
        <main className="flex min-h-0 grow flex-col">{children}</main>
      </div>
      {shell.identity.workspace === null ? null : (
        <BottomTabs theme={theme} shell={shell} />
      )}
    </div>
  );
}
