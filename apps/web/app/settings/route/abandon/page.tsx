import { roleAllows } from '@openlisten/core';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { AbandonReview } from '../../../../components/settings/AbandonReview.tsx';
import { AppShell } from '../../../../components/shell/AppShell.tsx';
import { NoWorkspace } from '../../../../components/shell/NoWorkspace.tsx';
import { getAbandonReview } from '../../../../lib/routes/queries/getAbandonReview.ts';
import { abandonParamsSchema } from '../../../../lib/schemas.ts';
import { getSettingsPage } from '../../../../lib/settings/queries/getSettingsPage.ts';
import { settingsUrl } from '../../../../lib/settings/settingsUrl.ts';

export const metadata: Metadata = { title: 'Disconnect anyway' };

export default async function AbandonPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = abandonParamsSchema.safeParse(await searchParams);
  if (!params.success) notFound();
  const settings = await getSettingsPage('read', params.data.project);
  if (settings === null) return <NoWorkspace title="Settings" />;
  const { shell, project, context } = settings;
  if (project === null) notFound();
  if (!roleAllows(context.role, 'manage-routes'))
    redirect(settingsUrl(project.id, 'routes'));
  const review = await getAbandonReview(context, project.id, params.data.route);
  if (review === null)
    redirect(settingsUrl(project.id, 'route', params.data.route));
  return (
    <AppShell shell={shell} title="Settings">
      <div className="w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8">
        <AbandonReview projectId={project.id} review={review} />
      </div>
    </AppShell>
  );
}
