'use client';

import type { KeywordGroup } from '@openlisten/core';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';

import { PROJECT_SAVE_PROBLEMS } from '../../lib/constants.ts';
import { saveProjectAction } from '../../lib/settings/actions/saveProjectAction.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type {
  KeywordChoice,
  ProjectChange,
  TermRules,
} from '../../lib/types.ts';
import { KeywordsEditor } from '../setup/KeywordsEditor.tsx';
import { useSaveResult } from '../toast/useSaveResult.ts';
import { SettingsEditor } from './SettingsEditor.tsx';
import { XQueryPanel } from './XQueryPanel.tsx';

export function KeywordsSettings({
  projectId,
  initial,
  groups,
  termRules,
  xPolling,
  worstCaseUsd,
}: {
  projectId: string;
  initial: KeywordChoice[];
  groups: readonly KeywordGroup[];
  termRules: TermRules;
  xPolling: boolean;
  worstCaseUsd: number | null;
}) {
  const router = useRouter();
  const [choices, setChoices] = useState(initial);
  const report = useSaveResult(PROJECT_SAVE_PROBLEMS);
  const [pending, startTransition] = useTransition();
  const change = useMemo<ProjectChange>(
    () => ({ kind: 'keywords', choices }),
    [choices],
  );
  return (
    <SettingsEditor
      projectId={projectId}
      title="Edit keywords"
      lead="Keep the terms that name your product clearly. Founder handles need your confirmation."
      pending={pending}
      saveDisabled={false}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        startTransition(async () => {
          const result = await saveProjectAction(projectId, change).catch(
            () => 'failed' as const,
          );
          report(result);
          if (result !== 'ok') return;
          router.push(settingsUrl(projectId, 'project'));
        });
      }}
    >
      <KeywordsEditor
        choices={choices}
        onChange={(next) => {
          setChoices(next);
        }}
        groups={groups}
        termRules={termRules}
      />
      {xPolling && worstCaseUsd !== null ? (
        <XQueryPanel
          projectId={projectId}
          change={change}
          worstCaseUsd={worstCaseUsd}
        />
      ) : null}
    </SettingsEditor>
  );
}
