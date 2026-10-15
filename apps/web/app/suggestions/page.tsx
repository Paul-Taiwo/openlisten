import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { EmptyState } from '../../components/EmptyState.tsx';
import { PageHeading } from '../../components/PageHeading.tsx';
import { AppShell } from '../../components/shell/AppShell.tsx';
import { SuggestionsInbox } from '../../components/suggestions/SuggestionsInbox.tsx';
import { Button } from '../../components/ui/button.tsx';
import { requireSession } from '../../lib/auth/requireSession.ts';
import { SETUP_PATH } from '../../lib/constants.ts';
import { projectById } from '../../lib/projects/projectById.ts';
import { projectParamSchema } from '../../lib/schemas.ts';
import { shellData } from '../../lib/shell/shellData.ts';
import { suggestionsData } from '../../lib/suggestions/suggestionsData.ts';

export const metadata: Metadata = { title: 'Suggestions' };

export default async function SuggestionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSession();
  const now = new Date();
  const { project } = projectParamSchema.parse(await searchParams);
  const choice = await projectById(project);
  if (choice === null) notFound();
  const shell = await shellData(choice, now);
  const { current } = choice;
  return (
    <AppShell shell={shell} title="Suggestions">
      <div className="w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8">
        <PageHeading
          title="Suggestions"
          description="New ways people refer to your product, for you to review."
        />
        {current === null ? (
          <EmptyState
            title="No project yet"
            body="Set up a project to start listening."
            action={
              <Button asChild className="h-8 max-sm:h-11">
                <Link href={SETUP_PATH}>Start setup</Link>
              </Button>
            }
          />
        ) : (
          <SuggestionsInbox
            key={current.id}
            projectId={current.id}
            data={await suggestionsData(current.id, now)}
          />
        )}
      </div>
    </AppShell>
  );
}
