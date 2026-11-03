import { KEYWORD_GROUPS, roleAllows } from '@openlisten/core';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { KeywordsSettings } from '../../../components/settings/KeywordsSettings.tsx';
import { AppShell } from '../../../components/shell/AppShell.tsx';
import { NoWorkspace } from '../../../components/shell/NoWorkspace.tsx';
import { projectParamSchema } from '../../../lib/schemas.ts';
import { getLiveKeywordChoices } from '../../../lib/settings/queries/getLiveKeywordChoices.ts';
import { getSettingsPage } from '../../../lib/settings/queries/getSettingsPage.ts';
import { settingsUrl } from '../../../lib/settings/settingsUrl.ts';
import { currentPlanLimits } from '../../../lib/plans/currentPlanLimits.ts';
import { termRules } from '../../../lib/setup/termRules.ts';

export const metadata: Metadata = { title: 'Edit keywords' };

export default async function KeywordsSettingsPage({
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
        <KeywordsSettings
          key={project.id}
          projectId={project.id}
          initial={await getLiveKeywordChoices(project.id)}
          groups={KEYWORD_GROUPS}
          termRules={termRules(await currentPlanLimits(context.workspaceId))}
          xPolling={project.xPolling}
          worstCaseUsd={project.previewWorstCaseUsd}
        />
      </div>
    </AppShell>
  );
}
