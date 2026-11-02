'use client';

import { PROJECT_SWITCH_FAILED } from '../../lib/constants.ts';
import type { ShellProject } from '../../lib/types.ts';
import { ChoiceMenu } from '../ChoiceMenu.tsx';
import { Icon } from '../Icon.tsx';
import { useSwitchProject } from './useSwitchProject.ts';

export function ProjectSwitcher({
  project,
  projects,
  packLine,
}: {
  project: ShellProject;
  projects: ShellProject[];
  packLine: string;
}) {
  const { pending, failed, switchTo } = useSwitchProject(project.id);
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
    <div className="grid gap-1">
      <ChoiceMenu
        title="Projects"
        align="start"
        value={project.id}
        options={projects.map((option) => ({
          value: option.id,
          name: option.name,
        }))}
        onChange={switchTo}
      >
        <button
          type="button"
          disabled={pending}
          aria-label={`Project: ${project.name}. Switch project`}
          className="flex items-center gap-2 rounded-md p-2 hover:bg-hover"
        >
          {summary}
          <Icon name="caret-right" />
        </button>
      </ChoiceMenu>
      {failed ? (
        <p role="alert" className="px-2 text-xs text-danger">
          {PROJECT_SWITCH_FAILED}
        </p>
      ) : null}
    </div>
  );
}
