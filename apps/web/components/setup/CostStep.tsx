'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { previewXAction } from '../../lib/cost/actions/previewXAction.ts';
import { saveCostAction } from '../../lib/cost/actions/saveCostAction.ts';
import {
  CHECKBOX_CLASS,
  COST_PROBLEMS,
  COST_RAISE_REASON,
  PREVIEW_PROBLEMS,
  SETUP_FORM_ID,
} from '../../lib/constants.ts';
import { formatCents } from '../../lib/format/formatCents.ts';
import { capValue } from '../../lib/cost/capValue.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { usePasswordConfirm } from '../../hooks/auth/usePasswordConfirm.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import type {
  CostData,
  CostSaveOutcome,
  PreviewOutcome,
} from '../../lib/types.ts';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { Button } from '../ui/button.tsx';
import { PreviewEstimate } from './PreviewEstimate.tsx';
import { SetupCard } from './SetupCard.tsx';
import { SetupField } from './SetupField.tsx';
import { WizardFooter } from './WizardFooter.tsx';
import { IntervalChoice } from './IntervalChoice.tsx';

export function CostStep({
  draftId,
  data,
}: {
  draftId: string;
  data: CostData;
}) {
  const router = useRouter();
  const [xCap, setXCap] = useState(String(data.xCapUsd));
  const [llmBudget, setLlmBudget] = useState(String(data.llmBudgetUsd));
  const [xEdited, setXEdited] = useState(false);
  const [llmEdited, setLlmEdited] = useState(false);
  const [interval, setPollInterval] = useState(data.pollIntervalOverride);
  const confirm = usePasswordConfirm();
  const [consent, setConsent] = useState(false);
  const [preview, setPreview] = useState<PreviewOutcome | null>(null);
  const [problem, setProblem] = useState<Exclude<CostSaveOutcome, 'ok'> | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  const submitLabel =
    preview?.status === 'ok' ? 'Continue' : 'Continue without preview';
  const save = (password: string | null) =>
    saveCostAction(draftId, {
      xCapUsd: capValue(xCap, xEdited, data.xCustom, data.xCapUsd),
      llmBudgetUsd: capValue(
        llmBudget,
        llmEdited,
        data.llmCustom,
        data.llmBudgetUsd,
      ),
      pollIntervalMinutes: interval,
      password,
    }).catch(() => 'failed' as const);
  return (
    <>
      <form
        id={SETUP_FORM_ID}
        onSubmit={(event) => {
          event.preventDefault();
          const target = submitTarget(event, 'routes');
          startTransition(() =>
            confirm.run({
              askFirst: false,
              reason: COST_RAISE_REASON,
              action: target === 'routes' ? submitLabel : 'Save',
              attempt: async (password) => {
                const outcome = await save(password);
                if (outcome === 'password') return 'password';
                if (outcome !== 'ok') {
                  setProblem(outcome);
                  return 'done';
                }
                router.push(setupUrl(draftId, target));
                return 'done';
              },
            }),
          );
        }}
      >
        <SetupCard
          title="Set a cap before X starts listening"
          lead="Every paid request is checked against the cap. A preview is an estimate, not permission to exceed it."
        >
          {preview !== null && preview.status !== 'ok' ? (
            <div role="alert" className="mb-5 rounded-md bg-fill p-4">
              {PREVIEW_PROBLEMS[preview.status]}
            </div>
          ) : null}
          <div className="grid gap-5 sm:grid-cols-2 sm:gap-6">
            <SetupField
              id="cost-x-cap"
              label="X monthly cap"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              required
              help="USD for this project. Each project has its own cap, so several projects can spend up to their combined caps. Resets at the start of each UTC month."
              value={xCap}
              onChange={(event) => {
                setXCap(event.target.value);
                setXEdited(true);
              }}
            />
            <IntervalChoice
              id="cost-interval"
              label="Poll interval"
              value={interval}
              effective={data.pollIntervalMinutes}
              defaults={data.interval}
              disabled={!data.xReady}
              onChange={setPollInterval}
            />
          </div>
          {data.xReady ? (
            <>
              <label className="mt-3.5 flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => {
                    setConsent(event.target.checked);
                  }}
                  className={CHECKBOX_CLASS}
                />
                Allow one paid X sample, up to{' '}
                {formatCents(data.previewWorstCaseUsd)}, within my cap
              </label>
              <Button
                type="button"
                disabled={!consent || pending}
                onClick={(event) => {
                  if (event.currentTarget.form?.reportValidity() !== true)
                    return;
                  startTransition(() =>
                    confirm.run({
                      askFirst: false,
                      reason: COST_RAISE_REASON,
                      action: 'Run cost preview',
                      attempt: async (password) => {
                        const saved = await save(password);
                        if (saved === 'password') return 'password';
                        if (saved !== 'ok') {
                          setProblem(saved);
                          return 'done';
                        }
                        setProblem(null);
                        setPreview(
                          await previewXAction(draftId, true, null).catch(
                            () => ({
                              status: 'failed' as const,
                            }),
                          ),
                        );
                        return 'done';
                      },
                    }),
                  );
                }}
                className="mt-4 h-8 max-sm:h-11"
              >
                Run cost preview
              </Button>
              {preview?.status === 'ok' ? (
                <PreviewEstimate preview={preview} />
              ) : null}
            </>
          ) : (
            <p className="mt-5 text-muted-foreground">
              X isn’t connected, so it won’t poll. You can add it in
              Connections.
            </p>
          )}
          <div className="my-6 border-t" />
          <div>
            <SetupField
              id="cost-llm-budget"
              label="LLM monthly budget"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              required
              help={
                data.llmLocal
                  ? 'Local Ollama has no API charge.'
                  : 'Hosted providers stop at this budget.'
              }
              value={llmBudget}
              onChange={(event) => {
                setLlmBudget(event.target.value);
                setLlmEdited(true);
              }}
            />
          </div>
          <p className="mt-5 max-w-[65ch] text-pretty text-muted-foreground">
            You can skip the paid preview and keep the hard cap. Sources stay
            off until the final step.
          </p>
          {problem === null ? null : (
            <p role="alert" className="mt-3 text-xs text-danger">
              {COST_PROBLEMS[problem]}
            </p>
          )}
        </SetupCard>
        <WizardFooter
          step="cost"
          submitLabel={submitLabel}
          disabled={pending}
        />
      </form>
      <PasswordConfirmDialog state={confirm.dialog} />
    </>
  );
}
