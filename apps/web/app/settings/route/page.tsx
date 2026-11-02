import { roleAllows } from '@openlisten/core';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { RouteSettings } from '../../../components/settings/RouteSettings.tsx';
import { AppShell } from '../../../components/shell/AppShell.tsx';
import { NoWorkspace } from '../../../components/shell/NoWorkspace.tsx';
import { getRoutes } from '../../../lib/routes/queries/getRoutes.ts';
import { routeParamsSchema } from '../../../lib/schemas.ts';
import { getSettingsPage } from '../../../lib/settings/queries/getSettingsPage.ts';
import { settingsUrl } from '../../../lib/settings/settingsUrl.ts';

export const metadata: Metadata = { title: 'Destination' };

export default async function RouteSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = routeParamsSchema.safeParse(await searchParams);
  if (!params.success) notFound();
  const settings = await getSettingsPage('read', params.data.project);
  if (settings === null) return <NoWorkspace title="Settings" />;
  const { shell, project, context } = settings;
  if (project === null) notFound();
  if (!roleAllows(context.role, 'manage-routes'))
    redirect(settingsUrl(project.id, 'routes'));
  const data = await getRoutes(context, {
    id: project.id,
    packs: project.packs.map((pack) => pack.id),
  });
  const saved =
    params.data.route === undefined
      ? null
      : data.routes.find((route) => route.id === params.data.route);
  if (saved === undefined) notFound();
  if (saved === null ? !data.canSave : !data.canRemove) notFound();
  return (
    <AppShell shell={shell} title="Settings">
      <div className="w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8">
        <RouteSettings
          key={`${project.id}:${saved === null ? 'new' : saved.id}`}
          projectId={project.id}
          saved={saved}
          labels={data.labels}
          canSave={data.canSave}
          kind={params.data.kind}
        />
      </div>
    </AppShell>
  );
}
