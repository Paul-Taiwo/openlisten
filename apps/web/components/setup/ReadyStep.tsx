'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { feedUrl } from '../../lib/feed/feedUrl.ts';
import { formatCents } from '../../lib/format/formatCents.ts';
import { plural } from '../../lib/format/plural.ts';
import { previewNote } from '../../lib/cost/previewNote.ts';
import { xDetail } from '../../lib/cost/xDetail.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { startListeningAction } from '../../lib/setup/startListeningAction.ts';
import type {
  CostData,
  LabelOption,
  ReadyPreview,
  SavedRoute,
  SetupDraft,
  StartOutcome,
} from '../../lib/types.ts';
import { routeSummary } from '../../lib/routes/routeSummary.ts';
import {
  CHECKBOX_CLASS,
  SETUP_FORM_ID,
  START_PROBLEMS,
} from '../../lib/constants.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import { SetupCard } from './SetupCard.tsx';
import { WizardFooter } from './WizardFooter.tsx';

export function ReadyStep({
  draft,
  packNames,
  briefSchedule,
  cost,
  preview,
  routes,
  routeLabels,
}: {
  draft: SetupDraft;
  packNames: string[];
  briefSchedule: string;
  cost: CostData;
  preview: ReadyPreview | null;
  routes: SavedRoute[];
  routeLabels: LabelOption[];
}) {
  const router = useRouter();
  const [problem, setProblem] = useState<Exclude<StartOutcome, 'ok'> | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  const [consent, setConsent] = useState(false);
  const rows = [
    {
      title: draft.name,
      detail: `${plural(draft.keywords.length, 'keyword', 'keywords')} selected`,
      note: null,
      step: 'product' as const,
    },
    {
      title:
        packNames.length === 0
          ? 'No region pack'
          : `${packNames.join(', ')} pack`,
      detail:
        packNames.length === 0
          ? 'Global labels only'
          : 'Local labels and language context enabled',
      note: null,
      step: 'region' as const,
    },
    {
      title: `X cap: ${formatCents(cost.xCapUsd)} · LLM budget: ${formatCents(cost.llmBudgetUsd)}`,
      detail: xDetail(cost),
      note: preview === null ? null : previewNote(preview),
      step: 'cost' as const,
    },
    ...(routes.length === 0
      ? [
          {
            title: 'No destinations',
            detail: 'Mentions stay in the feed',
            note: null,
            step: 'routes' as const,
          },
        ]
      : routes.map((route) => ({
          ...routeSummary(route, routeLabels),
          note: null,
          step: 'routes' as const,
        }))),
  ];
  return (
    <form
      id={SETUP_FORM_ID}
      onSubmit={(event) => {
        event.preventDefault();
        const target = submitTarget(event, 'ready');
        if (target !== 'ready') {
          router.push(setupUrl(draft.id, target));
          return;
        }
        startTransition(async () => {
          const outcome = await startListeningAction(
            draft.id,
            cost.xReady && consent,
          ).catch(() => 'failed' as const);
          if (outcome !== 'ok') {
            setProblem(outcome);
            return;
          }
          router.push(feedUrl({ project: draft.id }));
        });
      }}
    >
      <SetupCard
        title="Ready to start listening"
        lead="Review the choices that will take effect."
      >
        {rows.map((row, index) => (
          <div
            key={`${row.step}-${String(index)}`}
            className="flex items-center justify-between gap-6 border-b py-4"
          >
            <div>
              <b className="font-semibold">{row.title}</b>
              <p className="field-help">{row.detail}</p>
              {row.note === null ? null : (
                <p className="field-help">{row.note}</p>
              )}
            </div>
            <Link
              href={setupUrl(draft.id, row.step)}
              className="flex h-8 items-center px-3 font-semibold max-sm:h-11"
            >
              Edit
            </Link>
          </div>
        ))}
        <div className="border-b py-4">
          <b className="font-semibold">Daily brief</b>
          <p className="field-help">{briefSchedule}</p>
        </div>
        {cost.xReady ? (
          <label className="mt-5 flex min-h-9 items-center gap-2">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => {
                setConsent(event.target.checked);
              }}
              className={CHECKBOX_CLASS}
            />
            Start paid X polls within my {formatCents(cost.xCapUsd)} monthly cap
          </label>
        ) : null}
        {problem === null ? null : (
          <p role="alert" className="mt-4 text-xs text-danger">
            {START_PROBLEMS[problem]}
          </p>
        )}
      </SetupCard>
      <WizardFooter
        step="ready"
        submitLabel="Start listening"
        disabled={pending || (cost.xReady && !consent)}
      />
    </form>
  );
}
