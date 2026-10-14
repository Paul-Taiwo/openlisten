'use client';

import type { KeywordGroup } from '@openlisten/core';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  KEYWORD_GROUP_NAMES,
  KEYWORD_CHOICES_MAX,
  KEYWORD_TERM_PROBLEMS,
  MANUAL_KEYWORD_GROUP,
  SETUP_FORM_ID,
  SETUP_STEP_IDS,
  SUGGEST_NOTICES,
} from '../../lib/constants.ts';
import { isListeningTerm } from '../../lib/setup/isListeningTerm.ts';
import { generateSuggestionsAction } from '../../lib/setup/generateSuggestionsAction.ts';
import { saveKeywordsAction } from '../../lib/setup/saveKeywordsAction.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import { termProblem } from '../../lib/setup/termProblem.ts';
import type { KeywordChoice, TermRules } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import { FounderConfirmDialog } from './FounderConfirmDialog.tsx';
import { KeywordChip } from './KeywordChip.tsx';
import { SetupCard } from './SetupCard.tsx';
import { SetupField } from './SetupField.tsx';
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
  const [confirmed, setConfirmed] = useState(
    new Set(
      initial
        .filter((choice) => choice.group === 'founder' && choice.kept)
        .map((choice) => choice.term),
    ),
  );
  const [suggested, setSuggested] = useState(initial.length > 0);
  const [newTerm, setNewTerm] = useState('');
  const [notice, setNotice] = useState<keyof typeof SUGGEST_NOTICES | null>(
    null,
  );
  const [problem, setProblem] = useState<'empty' | 'unsaved' | null>(null);
  const [termError, setTermError] = useState<
    keyof typeof KEYWORD_TERM_PROBLEMS | null
  >(null);
  const [generating, startGenerating] = useTransition();
  const [saving, startSaving] = useTransition();
  const setKept = (term: string, kept: boolean) => {
    setChoices((current) =>
      current.map((choice) =>
        choice.term === term ? { ...choice, kept } : choice,
      ),
    );
  };
  const addTerm = () => {
    const term = newTerm.trim();
    if (term === '') return;
    if (
      choices.some((choice) => choice.term.toLowerCase() === term.toLowerCase())
    ) {
      setNewTerm('');
      return;
    }
    const issue = termProblem(term, choices, termRules);
    setTermError(issue);
    if (issue !== null) return;
    setNewTerm('');
    setChoices((current) => [
      ...current,
      { term, group: MANUAL_KEYWORD_GROUP, position: null, kept: true },
    ]);
  };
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
            () => ({ ok: false }),
          );
          if (!result.ok) {
            setProblem('unsaved');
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
        {groups.map((group) => {
          const terms = choices.filter((choice) => choice.group === group);
          if (terms.length === 0) return null;
          return (
            <section key={group} className="border-b py-4">
              <div className="mb-2 flex items-center justify-between gap-3">
                <h2 className="text-base font-medium">
                  {KEYWORD_GROUP_NAMES[group]}
                </h2>
                {group === 'founder' ? (
                  <span className="rounded-sm bg-fill px-2 py-1 text-xs leading-[1.4] font-medium text-(--warning)">
                    Please confirm
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {terms.map((choice) => {
                  const locked =
                    group === 'founder' && !confirmed.has(choice.term);
                  return (
                    <div key={choice.term} className="flex flex-wrap gap-2">
                      <KeywordChip
                        term={choice.term}
                        kept={choice.kept}
                        disabled={locked}
                        onChange={(kept) => {
                          setKept(choice.term, kept);
                        }}
                      />
                      {locked ? (
                        <FounderConfirmDialog
                          handle={choice.term}
                          onConfirm={() => {
                            setConfirmed(new Set(confirmed).add(choice.term));
                            setKept(choice.term, true);
                          }}
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
        <div className="mt-5">
          <SetupField
            id="new-keyword"
            label="Add a keyword"
            help="Press Add to include a term in the list."
            maxLength={termRules.maxLength}
            aria-invalid={termError !== null}
            value={newTerm}
            onChange={(event) => {
              setNewTerm(event.target.value);
              setTermError(null);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              addTerm();
            }}
          />
          <Button
            type="button"
            variant="ghost"
            onClick={addTerm}
            className="mt-2 h-8 max-sm:h-11"
          >
            <Icon name="plus" className="size-4" />
            Add
          </Button>
          {termError === null ? null : (
            <p role="alert" className="text-xs text-danger">
              {KEYWORD_TERM_PROBLEMS[termError]}
            </p>
          )}
        </div>
        <p className="mt-4 max-w-[65ch] text-pretty text-muted-foreground">
          Negative keywords exclude matching posts. Broad competitor and
          complaint terms can raise X cost.
        </p>
        {problem === null ? null : (
          <p role="alert" className="mt-3 text-xs text-danger">
            {problem === 'empty'
              ? 'Tick at least one keyword to listen for. Negative keywords and founder handles don’t count.'
              : 'Not saved. Try again.'}
          </p>
        )}
      </SetupCard>
      <WizardFooter step="keywords" submitLabel="Continue" disabled={saving} />
    </form>
  );
}
