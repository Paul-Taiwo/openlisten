import { roleAllows } from '@openlisten/core';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { ConnectReview } from '../../../components/settings/ConnectReview.tsx';
import { AppShell } from '../../../components/shell/AppShell.tsx';
import { NoWorkspace } from '../../../components/shell/NoWorkspace.tsx';
import { getStagedConnect } from '../../../lib/oauth/queries/getStagedConnect.ts';
import { getRoutes } from '../../../lib/routes/queries/getRoutes.ts';
import { connectParamsSchema } from '../../../lib/schemas.ts';
import { getSettingsPage } from '../../../lib/settings/queries/getSettingsPage.ts';
import { settingsUrl } from '../../../lib/settings/settingsUrl.ts';

export const metadata: Metadata = { title: 'Review destination' };

export default async function ConnectReviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = connectParamsSchema.safeParse(await searchParams);
  if (!params.success) notFound();
  const settings = await getSettingsPage('read', params.data.project);
  if (settings === null) return <NoWorkspace title="Settings" />;
  const { shell, project, context } = settings;
  if (project === null) notFound();
  if (!roleAllows(context.role, 'manage-routes'))
    redirect(settingsUrl(project.id, 'routes'));
  const view = await getStagedConnect(context, project.id, params.data.intent);
  if (view === null) redirect(settingsUrl(project.id, 'routes'));
  const data = await getRoutes(context, {
    id: project.id,
    packs: project.packs.map((pack) => pack.id),
  });
  return (
    <AppShell shell={shell} title="Settings">
      <div className="w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8">
        <ConnectReview
          projectId={project.id}
          projectName={project.product.name}
          draft={false}
          doneUrl={settingsUrl(project.id, 'routes')}
          view={view}
          labels={data.labels}
        />
      </div>
    </AppShell>
  );
}
