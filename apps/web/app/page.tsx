import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Feed } from '../components/feed/Feed.tsx';
import { AppShell } from '../components/shell/AppShell.tsx';
import { requireSession } from '../lib/auth/requireSession.ts';
import { feedMentions } from '../lib/feed/feedMentions.ts';
import { filterOptions } from '../lib/feed/filterOptions.ts';
import { labelOptions } from '../lib/feed/labelOptions.ts';
import { projectById } from '../lib/projects/projectById.ts';
import { SETUP_PATH } from '../lib/constants.ts';
import { feedParamsSchema, projectParamSchema } from '../lib/schemas.ts';
import { shellData } from '../lib/shell/shellData.ts';

export const metadata: Metadata = {
  title: { absolute: 'Mentions · Openlisten' },
};

export default async function MentionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSession();
  const now = new Date();
  const query = await searchParams;
  const params = feedParamsSchema.parse(query);
  const choice = await projectById(projectParamSchema.parse(query).project);
  if (choice === null) notFound();
  const shell = await shellData(choice, now);
  const { current } = choice;
  if (current === null) {
    return (
      <AppShell shell={shell} title="Mentions">
        <div className="px-6 py-10 text-muted-foreground">
          <h1 className="mb-2 text-base font-medium text-ink">
            No project yet
          </h1>
          <p>Set up a project to start listening.</p>
          <Link
            href={SETUP_PATH}
            className="mt-2 inline-flex h-7 items-center font-medium text-brand"
          >
            Start setup
          </Link>
        </div>
      </AppShell>
    );
  }
  const [result, labels] = await Promise.all([
    feedMentions(current.id, params, now),
    labelOptions(current.packs),
  ]);
  return (
    <AppShell shell={shell} title="Mentions">
      <Feed
        listKey={JSON.stringify([current.id, params])}
        projectId={current.id}
        initial={result.mentions}
        focusId={result.focusId}
        missingMention={result.missingMention}
        params={params}
        labelOptions={labels}
        filterOptions={filterOptions(labels)}
      />
    </AppShell>
  );
}
