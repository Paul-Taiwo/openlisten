import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '../../components/EmptyState.tsx';
import { PageHeading } from '../../components/PageHeading.tsx';
import { AiTab } from '../../components/settings/AiTab.tsx';
import { BriefTab } from '../../components/settings/BriefTab.tsx';
import { ProjectTab } from '../../components/settings/ProjectTab.tsx';
import { RoutesTab } from '../../components/settings/RoutesTab.tsx';
import { SecurityTab } from '../../components/settings/SecurityTab.tsx';
import { SettingsTabs } from '../../components/settings/SettingsTabs.tsx';
import { SourcesTab } from '../../components/settings/SourcesTab.tsx';
import { AppShell } from '../../components/shell/AppShell.tsx';
import { NoWorkspace } from '../../components/shell/NoWorkspace.tsx';
import { Button } from '../../components/ui/button.tsx';
import { connectionsData } from '../../lib/connections/connectionsData.ts';
import { liveSourcesData } from '../../lib/connections/liveSourcesData.ts';
import { SETUP_PATH } from '../../lib/constants.ts';
import { routesData } from '../../lib/routes/routesData.ts';
import { briefTabData } from '../../lib/settings/briefTabData.ts';
import { settingsParamsSchema } from '../../lib/schemas.ts';
import { settingsPage } from '../../lib/settings/settingsPage.ts';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tab, project: requested } = settingsParamsSchema.parse(
    await searchParams,
  );
  const settings = await settingsPage('read', requested);
  if (settings === null) return <NoWorkspace />;
  const { shell, project, context } = settings;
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
          <>
            <SettingsTabs projectId={project.id} tab={tab} />
            {tab === 'project' ? (
              <ProjectTab key={project.id} project={project} />
            ) : null}
            {tab === 'sources' ? (
              <SourcesTab
                key={project.id}
                projectId={project.id}
                data={await liveSourcesData(context, project)}
              />
            ) : null}
            {tab === 'routes' ? (
              <RoutesTab
                projectId={project.id}
                data={await routesData(context, {
                  id: project.id,
                  packs: project.packs.map((pack) => pack.id),
                })}
              />
            ) : null}
            {tab === 'brief' ? (
              <BriefTab
                key={project.id}
                projectId={project.id}
                projectName={project.product.name}
                data={await briefTabData(context, project.id)}
              />
            ) : null}
            {tab === 'security' ? <SecurityTab /> : null}
            {tab === 'ai' ? (
              <AiTab
                key={project.id}
                projectId={project.id}
                data={await connectionsData(context, project.id)}
              />
            ) : null}
          </>
        )}
      </div>
    </AppShell>
  );
}
