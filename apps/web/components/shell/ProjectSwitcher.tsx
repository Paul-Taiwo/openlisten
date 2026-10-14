'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTransition } from 'react';

import { BRIEFS_PATH } from '../../lib/constants.ts';
import { selectProject } from '../../lib/projects/selectProject.ts';
import type { ShellProject } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { ChoiceMenu } from '../ChoiceMenu.tsx';

export function ProjectSwitcher({
  project,
  projects,
  packLine,
}: {
  project: ShellProject;
  projects: ShellProject[];
  packLine: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const summary = (
    <>
      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-nav-current font-semibold">
        {project.name.slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 grow text-left">
        <span className="block truncate font-bold">{project.name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {packLine}
        </span>
      </span>
    </>
  );
  if (projects.length < 2) {
    return <div className="flex items-center gap-2 p-2">{summary}</div>;
  }
  return (
    <ChoiceMenu
      title="Projects"
      align="start"
      value={project.id}
      options={projects.map((option) => ({
        value: option.id,
        name: option.name,
      }))}
      onChange={(id) => {
        startTransition(async () => {
          await selectProject(id);
          router.replace(
            pathname.startsWith(BRIEFS_PATH) ? BRIEFS_PATH : pathname,
          );
          router.refresh();
        });
      }}
    >
      <button
        type="button"
        disabled={pending}
        className="flex items-center gap-2 rounded-md p-2 hover:bg-hover"
      >
        {summary}
        <Icon name="caret-right" />
      </button>
    </ChoiceMenu>
  );
}
