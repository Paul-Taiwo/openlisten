'use client';

import { SWITCH_FAILED } from '../../lib/constants.ts';
import type { MemberWorkspace } from '../../lib/types.ts';
import { ChoiceMenu } from '../ChoiceMenu.tsx';
import { Icon } from '../Icon.tsx';
import { useSwitchWorkspace } from './useSwitchWorkspace.ts';

export function WorkspaceSwitcher({
  workspace,
  workspaces,
}: {
  workspace: MemberWorkspace;
  workspaces: MemberWorkspace[];
}) {
  const { pending, failed, switchTo } = useSwitchWorkspace(workspace.id);
  const label = (
    <span className="truncate font-semibold text-ink">{workspace.name}</span>
  );
  if (workspaces.length < 2) {
    return <div className="flex min-h-9 items-center px-2.5">{label}</div>;
  }
  return (
    <div className="grid gap-1">
      <ChoiceMenu
        title="Workspaces"
        align="start"
        value={workspace.id}
        options={workspaces.map(({ id, name }) => ({ value: id, name }))}
        onChange={switchTo}
      >
        <button
          type="button"
          disabled={pending}
          aria-label={`Workspace: ${workspace.name}. Switch workspace`}
          className="flex min-h-9 w-full items-center justify-between gap-2 rounded-md px-2.5 text-left hover:bg-hover"
        >
          {label}
          <Icon name="caret-right" />
        </button>
      </ChoiceMenu>
      {failed ? (
        <p role="alert" className="px-2.5 text-xs text-danger">
          {SWITCH_FAILED}
        </p>
      ) : null}
    </div>
  );
}
