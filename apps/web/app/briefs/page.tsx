import type { Metadata } from 'next';
import Link from 'next/link';

import { BriefList } from '../../components/briefs/BriefList.tsx';
import { BriefView } from '../../components/briefs/BriefView.tsx';
import { EmptyState } from '../../components/EmptyState.tsx';
import { Icon } from '../../components/Icon.tsx';
import { PageHeading } from '../../components/PageHeading.tsx';
import { AppShell } from '../../components/shell/AppShell.tsx';
import { NoWorkspace } from '../../components/shell/NoWorkspace.tsx';
import { briefHistory } from '../../lib/briefs/briefHistory.ts';
import { briefOn } from '../../lib/briefs/briefOn.ts';
import { projectSchedule } from '../../lib/briefs/projectSchedule.ts';
import { briefPermalink } from '../../lib/briefs/briefPermalink.ts';
import { feedUrl } from '../../lib/feed/feedUrl.ts';
import { pageProject } from '../../lib/projects/pageProject.ts';
import { briefParamsSchema } from '../../lib/schemas.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import { shellData } from '../../lib/shell/shellData.ts';

export const metadata: Metadata = { title: 'Briefs' };

export default async function BriefsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { date, project } = briefParamsSchema.parse(await searchParams);
  const page = await pageProject('read', project);
  if (page === null) return <NoWorkspace title="Briefs" />;
  const { choice } = page;
  const shell = await shellData(page.scope, choice, new Date());
  const { current } = choice;
  const schedule =
    current === null
      ? null
      : await projectSchedule(page.scope.context, current.id);
  const entries = current === null ? [] : await briefHistory(current.id);
  const listed = entries.find((entry) => entry.date === date);
  const older =
    current === null || date === null || listed !== undefined
      ? null
      : await briefOn(current.id, date);
  const selected = listed ?? older ?? entries[0];
  const history =
    older === null
      ? entries
      : [...entries, older].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <AppShell shell={shell} title="Briefs">
      <div className="w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8">
        <PageHeading
          title="Briefs"
          description="A daily reading of what needs your attention."
          aside={
            current === null ? null : (
              <Link
                href={settingsUrl(current.id, 'brief')}
                className="hidden items-center gap-1 font-medium text-brand sm:flex"
              >
                <Icon name="gear-six" className="size-4" />
                Schedule
              </Link>
            )
          }
        />
        {current === null || selected === undefined ? (
          <EmptyState
            illustration="first-listen"
            title="The first brief is still ahead"
            body={
              schedule === null
                ? 'You can keep reviewing the live feed.'
                : `It will be prepared at ${schedule.time} ${schedule.timezone}. You can keep reviewing the live feed.`
            }
            action={
              <Link href={feedUrl({})} className="font-medium text-brand">
                Go to mentions
              </Link>
            }
          />
        ) : (
          <div className="grid gap-6 sm:grid-cols-[240px_minmax(0,1fr)]">
            <BriefList
              projectId={current.id}
              entries={history}
              selected={selected.date}
              briefTime={schedule === null ? null : schedule.time}
            />
            <BriefView
              entry={selected}
              schedule={schedule}
              permalink={briefPermalink(current.id, selected.date)}
            />
          </div>
        )}
      </div>
    </AppShell>
  );
}
