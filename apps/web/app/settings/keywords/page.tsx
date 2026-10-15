import { KEYWORD_GROUPS } from '@openlisten/core';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { KeywordsSettings } from '../../../components/settings/KeywordsSettings.tsx';
import { AppShell } from '../../../components/shell/AppShell.tsx';
import { NoWorkspace } from '../../../components/shell/NoWorkspace.tsx';
import { projectParamSchema } from '../../../lib/schemas.ts';
import { liveKeywordChoices } from '../../../lib/settings/liveKeywordChoices.ts';
import { settingsPage } from '../../../lib/settings/settingsPage.ts';
import { termRules } from '../../../lib/setup/termRules.ts';

export const metadata: Metadata = { title: 'Edit keywords' };

export default async function KeywordsSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { project: requested } = projectParamSchema.parse(await searchParams);
  const settings = await settingsPage('manage-project', requested);
  if (settings === null) return <NoWorkspace />;
  const { shell, project } = settings;
  if (project === null) notFound();
  return (
    <AppShell shell={shell} title="Settings">
      <div className="w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8">
        <KeywordsSettings
          key={project.id}
          projectId={project.id}
          initial={await liveKeywordChoices(project.id)}
          groups={KEYWORD_GROUPS}
          termRules={termRules()}
          xPolling={project.xPolling}
          worstCaseUsd={project.previewWorstCaseUsd}
        />
      </div>
    </AppShell>
  );
}
