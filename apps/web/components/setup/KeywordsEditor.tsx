'use client';

import type { KeywordGroup } from '@openlisten/core';
import { useState } from 'react';

import {
  KEYWORD_GROUP_NAMES,
  KEYWORD_TERM_PROBLEMS,
  PLAN_KEYWORD_COUNT,
} from '../../lib/constants.ts';
import { addedTerms } from '../../lib/setup/addedTerms.ts';
import { isListeningTerm } from '../../lib/setup/isListeningTerm.ts';
import type { KeywordChoice, TermRules } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import { FounderConfirmDialog } from './FounderConfirmDialog.tsx';
import { KeywordChip } from './KeywordChip.tsx';
import { SetupField } from './SetupField.tsx';

export function KeywordsEditor({
  choices,
  onChange,
  groups,
  termRules,
}: {
  choices: KeywordChoice[];
  onChange: (choices: KeywordChoice[]) => void;
  groups: readonly KeywordGroup[];
  termRules: TermRules;
}) {
  const [confirmed, setConfirmed] = useState(
    () =>
      new Set(
        choices
          .filter((choice) => choice.group === 'founder' && choice.kept)
          .map((choice) => choice.term),
      ),
  );
  const [newTerm, setNewTerm] = useState('');
  const listening = choices.filter(isListeningTerm).length;
  const [termError, setTermError] = useState<
    keyof typeof KEYWORD_TERM_PROBLEMS | null
  >(null);
  const setKept = (term: string, kept: boolean) => {
    onChange(
      choices.map((choice) =>
        choice.term === term ? { ...choice, kept } : choice,
      ),
    );
  };
  const addTerm = () => {
    const addition = addedTerms(newTerm, choices, termRules);
    setTermError(addition.problem);
    if (addition.choices === null) return;
    setNewTerm('');
    if (addition.choices !== choices) onChange(addition.choices);
  };
  return (
    <>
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
      {termRules.maxKeywords === null ? null : (
        <p
          role="status"
          className={
            listening > termRules.maxKeywords
              ? 'mt-4 text-xs text-danger'
              : 'mt-4 field-help'
          }
        >
          {PLAN_KEYWORD_COUNT(listening, termRules.maxKeywords)}
        </p>
      )}
      <div className="mt-5">
        <SetupField
          id="new-keyword"
          label="Add a keyword"
          help="Separate keywords with commas, then press Add."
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
        Negative keywords exclude matching posts. Broad competitor and complaint
        terms can raise X cost.
      </p>
    </>
  );
}
