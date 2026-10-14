'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { feedUrl } from '../../lib/feed/feedUrl.ts';
import { plural } from '../../lib/format/plural.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { startListeningAction } from '../../lib/setup/startListeningAction.ts';
import type { SetupDraft, StartOutcome } from '../../lib/types.ts';
import { SETUP_FORM_ID, START_PROBLEMS } from '../../lib/constants.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import { SetupCard } from './SetupCard.tsx';
import { WizardFooter } from './WizardFooter.tsx';

export function ReadyStep({
  draft,
  packNames,
  briefSchedule,
}: {
  draft: SetupDraft;
  packNames: string[];
  briefSchedule: string;
}) {
  const router = useRouter();
  const [problem, setProblem] = useState<Exclude<StartOutcome, 'ok'> | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  const rows = [
    {
      title: draft.name,
      detail: `${plural(draft.keywords.length, 'keyword', 'keywords')} selected`,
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
      step: 'region' as const,
    },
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
          const outcome = await startListeningAction(draft.id).catch(
            () => 'failed' as const,
          );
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
        {rows.map((row) => (
          <div
            key={row.step}
            className="flex items-center justify-between gap-6 border-b py-4"
          >
            <div>
              <b className="font-medium">{row.title}</b>
              <p className="mt-1 text-xs text-muted-foreground">{row.detail}</p>
            </div>
            <Link
              href={setupUrl(draft.id, row.step)}
              className="flex h-8 items-center px-3 font-medium max-sm:h-11"
            >
              Edit
            </Link>
          </div>
        ))}
        <div className="border-b py-4">
          <b className="font-medium">Daily brief</b>
          <p className="mt-1 text-xs text-muted-foreground">{briefSchedule}</p>
        </div>
        {problem === null ? null : (
          <p role="alert" className="mt-4 text-xs text-danger">
            {START_PROBLEMS[problem]}
          </p>
        )}
      </SetupCard>
      <WizardFooter
        step="ready"
        submitLabel="Start listening"
        disabled={pending}
      />
    </form>
  );
}
