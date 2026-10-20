'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';

import { PROJECT_SAVE_PROBLEMS } from '../../lib/constants.ts';
import { saveProjectAction } from '../../lib/settings/actions/saveProjectAction.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type {
  PackOption,
  ProjectChange,
  ProjectSaveOutcome,
} from '../../lib/types.ts';
import { RegionPicker } from '../setup/RegionPicker.tsx';
import { SettingsEditor } from './SettingsEditor.tsx';
import { XQueryPanel } from './XQueryPanel.tsx';

export function RegionSettings({
  projectId,
  packs,
  chosen,
  xPolling,
  worstCaseUsd,
}: {
  projectId: string;
  packs: PackOption[];
  chosen: string[];
  xPolling: boolean;
  worstCaseUsd: number | null;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState(chosen);
  const [problem, setProblem] = useState<Exclude<
    ProjectSaveOutcome,
    'ok'
  > | null>(null);
  const [pending, startTransition] = useTransition();
  const change = useMemo<ProjectChange>(
    () => ({ kind: 'region', packs: selected }),
    [selected],
  );
  return (
    <SettingsEditor
      projectId={projectId}
      title="Change region packs"
      lead="The core works everywhere. Region packs add local language, complaint labels and verified watchlists."
      problem={problem === null ? null : PROJECT_SAVE_PROBLEMS[problem]}
      pending={pending}
      saveDisabled={false}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        startTransition(async () => {
          const result = await saveProjectAction(projectId, change).catch(
            () => 'failed' as const,
          );
          if (result !== 'ok') {
            setProblem(result);
            return;
          }
          router.push(settingsUrl(projectId, 'project'));
        });
      }}
    >
      <RegionPicker
        packs={packs}
        selected={selected}
        onChange={(next) => {
          setSelected(next);
          setProblem(null);
        }}
      />
      <p className="mb-5 max-w-[65ch] text-pretty text-muted-foreground">
        Leave the pack off for global labels only. No guessed locations or
        geographic filtering.
      </p>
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
