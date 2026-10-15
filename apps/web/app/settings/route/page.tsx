import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { RouteSettings } from '../../../components/settings/RouteSettings.tsx';
import { AppShell } from '../../../components/shell/AppShell.tsx';
import { requireSession } from '../../../lib/auth/requireSession.ts';
import { routesData } from '../../../lib/routes/routesData.ts';
import { routeParamsSchema } from '../../../lib/schemas.ts';
import { settingsPage } from '../../../lib/settings/settingsPage.ts';

export const metadata: Metadata = { title: 'Route' };

export default async function RouteSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSession();
  const params = routeParamsSchema.safeParse(await searchParams);
  if (!params.success) notFound();
  const { shell, project } = await settingsPage(params.data.project);
  if (project === null) notFound();
  const data = await routesData({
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
        />
      </div>
    </AppShell>
  );
}
