import { roleAllows } from '@openlisten/core';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { RegionSettings } from '../../../components/settings/RegionSettings.tsx';
import { AppShell } from '../../../components/shell/AppShell.tsx';
import { NoWorkspace } from '../../../components/shell/NoWorkspace.tsx';
import { UNAVAILABLE_PACK_NOTICE } from '../../../lib/constants.ts';
import { projectParamSchema } from '../../../lib/schemas.ts';
import { getSettingsPage } from '../../../lib/settings/queries/getSettingsPage.ts';
import { settingsUrl } from '../../../lib/settings/settingsUrl.ts';

export const metadata: Metadata = { title: 'Change region packs' };

export default async function RegionSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { project: requested } = projectParamSchema.parse(await searchParams);
  const settings = await getSettingsPage('read', requested);
  if (settings === null) return <NoWorkspace title="Settings" />;
  const { shell, project, context } = settings;
  if (project === null) notFound();
  if (!roleAllows(context.role, 'manage-project'))
    redirect(settingsUrl(project.id, 'project'));
  return (
    <AppShell shell={shell} title="Settings">
      <div className="w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8">
        <RegionSettings
          key={project.id}
          projectId={project.id}
          packs={[
            ...project.installedPacks,
            ...project.packs
              .filter((pack) => !pack.installed)
              .map((pack) => ({
                id: pack.id,
                name: pack.name,
                description: UNAVAILABLE_PACK_NOTICE(pack.id),
                installed: false,
              })),
          ]}
          chosen={project.packs.map((pack) => pack.id)}
          xPolling={project.xPolling}
          worstCaseUsd={project.previewWorstCaseUsd}
        />
      </div>
    </AppShell>
  );
}
