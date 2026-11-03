'use client';

import { cn } from 'cn';
import Link from 'next/link';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState, type ReactNode } from 'react';

import { logout } from '../../app/login/logout.ts';
import {
  ACCOUNT_PATH,
  ADMIN_PATH,
  NEW_PROJECT_LABEL,
  PROJECT_SWITCH_FAILED,
  SETUP_PATH,
  SWITCH_FAILED,
} from '../../lib/constants.ts';
import { roleLine } from '../../lib/shell/roleLine.ts';
import { toggleTheme } from '../../lib/theme/toggleTheme.ts';
import type {
  MemberWorkspace,
  ShellData,
  ShellProject,
  Theme,
} from '../../lib/types.ts';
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
import { useSwitchProject } from './useSwitchProject.ts';
import { useSwitchWorkspace } from './useSwitchWorkspace.ts';

function DrawerWorkspaces({
  workspace,
  workspaces,
  onSwitched,
}: {
  workspace: MemberWorkspace;
  workspaces: MemberWorkspace[];
  onSwitched: () => void;
}) {
  const { pending, failed, switchTo } = useSwitchWorkspace(
    workspace.id,
    onSwitched,
  );
  return (
    <>
      <p className="drawer-label">Workspace</p>
      {workspaces.length < 2 ? (
        <p className="px-3 py-1.5 text-ink">{workspace.name}</p>
      ) : (
        workspaces.map(({ id, name }) => (
          <button
            key={id}
            type="button"
            disabled={pending}
            aria-current={id === workspace.id ? 'true' : undefined}
            onClick={() => {
              switchTo(id);
            }}
            className={cn(
              'drawer-row',
              id === workspace.id && 'drawer-row-current',
            )}
          >
            {name}
          </button>
        ))
      )}
      {failed ? (
        <p role="alert" className="px-3 text-xs text-danger">
          {SWITCH_FAILED}
        </p>
      ) : null}
    </>
  );
}

function DrawerProjects({
  project,
  projects,
  onSwitched,
}: {
  project: ShellProject;
  projects: ShellProject[];
  onSwitched: () => void;
}) {
  const { pending, failed, switchTo } = useSwitchProject(
    project.id,
    onSwitched,
  );
  return (
    <>
      <p className="drawer-label">Project</p>
      {projects.map(({ id, name }) => (
        <button
          key={id}
          type="button"
          disabled={pending}
          aria-current={id === project.id ? 'true' : undefined}
          onClick={() => {
            switchTo(id);
          }}
          className={cn(
            'drawer-row',
            id === project.id && 'drawer-row-current',
          )}
        >
          {name}
        </button>
      ))}
      {failed ? (
        <p role="alert" className="px-3 text-xs text-danger">
          {PROJECT_SWITCH_FAILED}
        </p>
      ) : null}
    </>
  );
}

export function MobileMenu({
  theme,
  shell,
  trigger,
}: {
  theme: Theme;
  shell: ShellData;
  trigger: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
  };
  const { identity } = shell;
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
            {identity.workspace === null ? null : (
              <>
                <DrawerWorkspaces
                  workspace={identity.workspace}
                  workspaces={identity.workspaces}
                  onSwitched={close}
                />
                {shell.project === null ? null : (
                  <DrawerProjects
                    project={shell.project}
                    projects={shell.projects}
                    onSwitched={close}
                  />
                )}
                {shell.project === null ||
                !shell.canAddProject ||
                shell.projectLimit !== null ? null : (
                  <Link
                    href={SETUP_PATH}
                    className="drawer-row"
                    onClick={close}
                  >
                    {NEW_PROJECT_LABEL}
                  </Link>
                )}
                <p className="drawer-label">Pages</p>
                <NavLinks
                  variant="drawer"
                  suggestionCount={shell.suggestionCount}
                  onNavigate={close}
                />
              </>
            )}
            <p className="drawer-label">Signed in as</p>
            <p className="px-3 py-1.5 break-all text-ink">
              {identity.email} · {roleLine(identity)}
            </p>
            <Link
              href={ACCOUNT_PATH}
              className="drawer-row"
              onClick={() => {
                setOpen(false);
              }}
            >
              Account
            </Link>
            {identity.superAdmin ? (
              <Link
                href={ADMIN_PATH}
                className="drawer-row"
                onClick={() => {
                  setOpen(false);
                }}
              >
                Admin
              </Link>
            ) : null}
            <form
              action={toggleTheme}
              onSubmit={() => {
                setOpen(false);
              }}
            >
              <button type="submit" className="drawer-row">
                {theme === 'dark'
                  ? 'Switch to light theme'
                  : 'Switch to dark theme'}
              </button>
            </form>
            <form action={logout}>
              <button type="submit" className="drawer-row">
                Sign out
              </button>
            </form>
          </nav>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
