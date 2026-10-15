import Link from 'next/link';

import { ACCOUNT_PATH, HOME_PATH } from '../../lib/constants.ts';
import { formatUsd } from '../../lib/format/formatUsd.ts';
import { plural } from '../../lib/format/plural.ts';
import { packLine } from '../../lib/shell/packLine.ts';
import { spendPercent } from '../../lib/shell/spendPercent.ts';
import type { ShellData } from '../../lib/types.ts';
import { Wordmark } from '../Wordmark.tsx';
import { FooterActions } from './FooterActions.tsx';
import { NavLinks } from './NavLinks.tsx';
import { ProjectSwitcher } from './ProjectSwitcher.tsx';

export function Sidebar({ shell }: { shell: ShellData }) {
  return (
    <aside className="sticky top-0 hidden h-dvh w-(--sidebar-width) shrink-0 flex-col gap-6 border-r bg-sidebar px-3 py-6 wide:flex">
      <Link href={HOME_PATH} className="px-2">
        <Wordmark />
      </Link>
      {shell.project === null ? null : (
        <ProjectSwitcher
          project={shell.project}
          projects={shell.projects}
          packLine={packLine(shell.packNames)}
        />
      )}
      <nav aria-label="Main">
        <NavLinks variant="rail" suggestionCount={shell.suggestionCount} />
      </nav>
      <div className="mt-auto grid gap-3 px-2">
        <div className="border-b pb-6">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span>X spend this month</span>
            <b className="font-mono font-normal">
              {formatUsd(shell.spentUsd)} / {formatUsd(shell.capUsd)}
            </b>
          </div>
          <div className="mt-3 h-0.5 rounded-xs bg-line">
            <span
              className="block h-full bg-muted-foreground"
              style={{
                width: `${String(spendPercent(shell.spentUsd, shell.capUsd))}%`,
              }}
            />
          </div>
        </div>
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
        <div className="flex items-center justify-between gap-3">
          <Link
            href={ACCOUNT_PATH}
            className="text-xs text-muted-foreground hover:text-ink"
          >
            Account
          </Link>
          <FooterActions />
        </div>
      </div>
    </aside>
  );
}
