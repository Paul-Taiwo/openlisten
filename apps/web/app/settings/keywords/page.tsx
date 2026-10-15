import { KEYWORD_GROUPS } from '@openlisten/core';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { KeywordsSettings } from '../../../components/settings/KeywordsSettings.tsx';
import { AppShell } from '../../../components/shell/AppShell.tsx';
import { requireSession } from '../../../lib/auth/requireSession.ts';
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
  await requireSession();
  const { project: requested } = projectParamSchema.parse(await searchParams);
  const { shell, project } = await settingsPage(requested);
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
