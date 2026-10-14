import { Feed } from '../components/feed/Feed.tsx';
import { AppShell } from '../components/shell/AppShell.tsx';
import { requireSession } from '../lib/auth/requireSession.ts';
import { feedMentions } from '../lib/feed/feedMentions.ts';
import { filterOptions } from '../lib/feed/filterOptions.ts';
import { labelOptions } from '../lib/feed/labelOptions.ts';
import { projectChoice } from '../lib/projects/projectChoice.ts';
import { feedParamsSchema } from '../lib/schemas.ts';
import { shellData } from '../lib/shell/shellData.ts';

export default async function MentionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSession();
  const now = new Date();
  const params = feedParamsSchema.parse(await searchParams);
  const choice = await projectChoice();
  const shell = await shellData(choice, now);
  const { current } = choice;
  if (current === null) {
    return (
      <AppShell shell={shell} title="Mentions">
        <div className="px-6 py-10 text-muted-foreground">
          <h1 className="mb-2 text-base font-medium text-ink">
            No project yet
          </h1>
          <p>Create a project to start listening.</p>
        </div>
      </AppShell>
    );
  }
  const [mentions, labels] = await Promise.all([
    feedMentions(current.id, params, now),
    labelOptions(current.packs),
  ]);
  return (
    <AppShell shell={shell} title="Mentions">
      <Feed
        listKey={JSON.stringify([current.id, params])}
        initial={mentions}
        params={params}
        labelOptions={labels}
        filterOptions={filterOptions(labels)}
      />
    </AppShell>
  );
}
