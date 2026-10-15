import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { BriefView } from '../../../components/briefs/BriefView.tsx';
import { Icon } from '../../../components/Icon.tsx';
import { PageHeading } from '../../../components/PageHeading.tsx';
import { AppShell } from '../../../components/shell/AppShell.tsx';
import { NoWorkspace } from '../../../components/shell/NoWorkspace.tsx';
import { briefHistoryUrl } from '../../../lib/briefs/briefHistoryUrl.ts';
import { briefOn } from '../../../lib/briefs/briefOn.ts';
import { pageProject } from '../../../lib/projects/pageProject.ts';
import { briefParamsSchema } from '../../../lib/schemas.ts';
import { serverConfig } from '../../../lib/server/serverConfig.ts';
import { shellData } from '../../../lib/shell/shellData.ts';

export const metadata: Metadata = { title: 'Daily brief' };

export default async function DailyBriefPage({
  params,
  searchParams,
}: {
  params: Promise<{ date: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { date, project } = briefParamsSchema.parse({
    ...(await searchParams),
    date: (await params).date,
  });
  const page = await pageProject('read', project);
  if (page === null) return <NoWorkspace title="Briefs" />;
  const { choice } = page;
  if (date === null) notFound();
  const { current } = choice;
  if (current === null) notFound();
  const entry = await briefOn(current.id, date);
  if (entry === null) notFound();
  const shell = await shellData(page.scope, choice, new Date());
  const config = serverConfig();
  return (
    <AppShell shell={shell} title="Daily brief">
      <div className="w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8">
        <PageHeading
          title="Daily brief"
          description="A saved reading of the previous 24 hours."
          aside={
            <Link
              href={briefHistoryUrl(current.id, entry.date)}
              className="flex items-center gap-1 text-brand"
            >
              <Icon name="arrow-left" />
              Brief history
            </Link>
          }
        />
        <BriefView
          entry={entry}
          timeZone={config.BRIEF_TIMEZONE}
          briefTime={config.BRIEF_TIME}
          permalink={null}
        />
      </div>
    </AppShell>
  );
}
