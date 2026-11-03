import Link from 'next/link';

import {
  HOME_PATH,
  NEW_PROJECT_LABEL,
  PLAN_PROJECT_LIMIT,
  SETUP_PATH,
} from '../../lib/constants.ts';
import { formatUsd } from '../../lib/format/formatUsd.ts';
import { plural } from '../../lib/format/plural.ts';
import { packLine } from '../../lib/shell/packLine.ts';
import { roleLine } from '../../lib/shell/roleLine.ts';
import { spendPercent } from '../../lib/shell/spendPercent.ts';
import type { ShellData } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { ThemeToggle } from '../ThemeToggle.tsx';
import { Wordmark } from '../Wordmark.tsx';
import { AccountMenu } from './AccountMenu.tsx';
import { NavLinks } from './NavLinks.tsx';
import { ProjectSwitcher } from './ProjectSwitcher.tsx';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.tsx';

export function Sidebar({ shell }: { shell: ShellData }) {
  const { identity } = shell;
  return (
    <aside className="app-sidebar sticky top-0 hidden h-dvh w-(--sidebar-width) shrink-0 flex-col gap-6 border-r bg-sidebar px-3 py-6 wide:flex">
      <Link href={HOME_PATH} className="px-2">
        <Wordmark />
      </Link>
      {identity.workspace === null ? null : (
        <div className="grid gap-2">
          <WorkspaceSwitcher
            workspace={identity.workspace}
            workspaces={identity.workspaces}
          />
          {shell.project === null ? null : (
            <ProjectSwitcher
              project={shell.project}
              projects={shell.projects}
              packLine={packLine(shell.packNames)}
            />
          )}
          {shell.project === null ||
          !shell.canAddProject ? null : shell.projectLimit !== null ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">
              {PLAN_PROJECT_LIMIT(shell.projectLimit)}
            </p>
          ) : (
            <Link
              href={SETUP_PATH}
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-hover hover:text-ink"
            >
              <Icon name="plus" />
              {NEW_PROJECT_LABEL}
            </Link>
          )}
        </div>
      )}
      {identity.workspace === null ? null : (
        <nav aria-label="Main">
          <NavLinks variant="rail" suggestionCount={shell.suggestionCount} />
        </nav>
      )}
      <div className="mt-auto grid gap-3 px-2">
        {shell.project === null ? null : <ProjectSpend shell={shell} />}
        <div className="flex items-center justify-between gap-1.5">
          <AccountMenu identity={identity} role={roleLine(identity)} />
          <ThemeToggle />
        </div>
      </div>
    </aside>
  );
}

function ProjectSpend({ shell }: { shell: ShellData }) {
  const { spend } = shell;
  return (
    <>
      {spend === null ? null : (
        <div className="border-b pb-6">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span>X spend this month</span>
            <b className="font-mono font-normal">
              {formatUsd(spend.spentUsd)} / {formatUsd(spend.capUsd)}
            </b>
          </div>
          <div className="mt-3 h-0.5 rounded-xs bg-line">
            <span
              className="block h-full bg-muted-foreground"
              style={{
                width: `${String(spendPercent(spend.spentUsd, spend.capUsd))}%`,
              }}
            />
          </div>
        </div>
      )}
      <span className="text-xs text-muted-foreground">
        {shell.sourceCount === 0 ? (
          'No sources are on'
        ) : (
          <>
            <i className="mr-1.5 inline-block size-1.5 rounded-full bg-brand align-middle" />
            Listening to {plural(shell.sourceCount, 'source', 'sources')}
          </>
        )}
      </span>
    </>
  );
}
