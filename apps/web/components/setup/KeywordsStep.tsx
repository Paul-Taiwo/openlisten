'use client';

import type { KeywordGroup } from '@openlisten/core';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  KEYWORD_CHOICES_MAX,
  SETUP_FORM_ID,
  SETUP_STEP_IDS,
  SUGGEST_NOTICES,
  PLAN_PROBLEMS,
} from '../../lib/constants.ts';
import { isListeningTerm } from '../../lib/setup/isListeningTerm.ts';
import { generateSuggestionsAction } from '../../lib/setup/generateSuggestionsAction.ts';
import { saveKeywordsAction } from '../../lib/setup/saveKeywordsAction.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import type {
  KeywordChoice,
  KeywordsSaveResult,
  TermRules,
} from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { KeywordsEditor } from './KeywordsEditor.tsx';
import { SetupCard } from './SetupCard.tsx';
import { WizardFooter } from './WizardFooter.tsx';

export function KeywordsStep({
  draftId,
  initial,
  groups,
  termRules,
}: {
  draftId: string;
  initial: KeywordChoice[];
  groups: readonly KeywordGroup[];
  termRules: TermRules;
}) {
  const router = useRouter();
  const [choices, setChoices] = useState(initial);
  const [suggested, setSuggested] = useState(initial.length > 0);
  const [notice, setNotice] = useState<keyof typeof SUGGEST_NOTICES | null>(
    null,
  );
  const [problem, setProblem] = useState<'empty' | 'unsaved' | 'plan' | null>(
    null,
  );
  const [generating, startGenerating] = useTransition();
  const [saving, startSaving] = useTransition();
  return (
    <form
      id={SETUP_FORM_ID}
      onSubmit={(event) => {
        event.preventDefault();
        if (generating) return;
        const target = submitTarget(event, 'region');
        const forward =
          target !== 'connections' &&
          SETUP_STEP_IDS.indexOf(target) > SETUP_STEP_IDS.indexOf('keywords');
        if (forward && !choices.some(isListeningTerm)) {
          setProblem('empty');
          return;
        }
        startSaving(async () => {
          const result = await saveKeywordsAction(draftId, choices).catch(
            (): KeywordsSaveResult => ({ ok: false }),
          );
          if (!result.ok) {
            setProblem('problem' in result ? 'plan' : 'unsaved');
            return;
          }
          router.push(
            setupUrl(
              draftId,
              target,
              target === 'connections' ? 'keywords' : undefined,
            ),
          );
        });
      }}
    >
      <SetupCard
        title="Choose the words worth listening for"
        lead="Suggested terms are a draft. Keep the ones that name your product clearly. Founder handles need your confirmation."
      >
        {notice === null ? null : (
          <div role="status" className="mb-4 rounded-md bg-fill p-4">
            <b className="font-medium">{SUGGEST_NOTICES[notice].title}</b>
            <p className="mt-1 text-muted-foreground">
              {SUGGEST_NOTICES[notice].body}
            </p>
            {notice === 'no-ai' ? (
              <Button
                type="submit"
                name="step"
                value="connections"
                formNoValidate
                variant="outline"
                className="mt-3 h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
              >
                Add provider
              </Button>
            ) : null}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {suggested
              ? 'AI suggestions · review before use'
              : 'No suggestions yet'}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={generating}
            onClick={() => {
              startGenerating(async () => {
                const outcome = await generateSuggestionsAction(draftId).catch(
                  () => null,
                );
                if (outcome === null) {
                  setNotice('failed');
                  return;
                }
                if (outcome.status !== 'ok') {
                  setNotice(outcome.status);
                  return;
                }
                setNotice(null);
                setSuggested(true);
                setChoices((current) => {
                  const known = new Set(
                    current.map((choice) => choice.term.toLowerCase()),
                  );
                  return [
                    ...current,
                    ...outcome.suggestions.filter(
                      (choice) => !known.has(choice.term.toLowerCase()),
                    ),
                  ].slice(0, KEYWORD_CHOICES_MAX);
                });
              });
            }}
            className="h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
          >
            Generate suggestions
          </Button>
        </div>
        <KeywordsEditor
          choices={choices}
          onChange={setChoices}
          groups={groups}
          termRules={termRules}
        />
        {problem === null ? null : (
          <p role="alert" className="mt-3 text-xs text-danger">
            {problem === 'empty'
              ? 'Tick at least one keyword to listen for. Negative keywords and founder handles don’t count.'
              : problem === 'plan'
                ? `Not saved. ${PLAN_PROBLEMS['plan-keywords']}`
                : 'Not saved. Try again.'}
          </p>
        )}
      </SetupCard>
      <WizardFooter step="keywords" submitLabel="Continue" disabled={saving} />
    </form>
  );
}
