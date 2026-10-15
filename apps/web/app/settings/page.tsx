import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '../../components/EmptyState.tsx';
import { PageHeading } from '../../components/PageHeading.tsx';
import { ProjectTab } from '../../components/settings/ProjectTab.tsx';
import { AppShell } from '../../components/shell/AppShell.tsx';
import { Button } from '../../components/ui/button.tsx';
import { requireSession } from '../../lib/auth/requireSession.ts';
import { SETUP_PATH } from '../../lib/constants.ts';
import { projectParamSchema } from '../../lib/schemas.ts';
import { settingsPage } from '../../lib/settings/settingsPage.ts';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSession();
  const { project: requested } = projectParamSchema.parse(await searchParams);
  const { shell, project } = await settingsPage(requested);
  return (
    <AppShell shell={shell} title="Settings">
      <div className="w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8">
        <PageHeading
          title="Settings"
          description="Your product, connections and delivery preferences."
          aside={
            project === null ? null : (
              <span className="tag">{project.product.name}</span>
            )
          }
        />
        {project === null ? (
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
          <ProjectTab key={project.id} project={project} />
        )}
      </div>
    </AppShell>
  );
}
