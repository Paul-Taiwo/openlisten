'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { previewXAction } from '../../lib/cost/previewXAction.ts';
import { saveCostAction } from '../../lib/cost/saveCostAction.ts';
import {
  CHECKBOX_CLASS,
  COST_PROBLEMS,
  PREVIEW_PROBLEMS,
  SELECT_CLASS,
  SETUP_FORM_ID,
  X_POLL_INTERVAL_OPTIONS,
} from '../../lib/constants.ts';
import { formatCents } from '../../lib/format/formatCents.ts';
import { capValue } from '../../lib/cost/capValue.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import type {
  CostData,
  CostSaveOutcome,
  PreviewOutcome,
} from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { Label } from '../ui/label.tsx';
import { SetupCard } from './SetupCard.tsx';
import { SetupField } from './SetupField.tsx';
import { WizardFooter } from './WizardFooter.tsx';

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
  const [interval, setPollInterval] = useState(data.pollIntervalMinutes);
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [preview, setPreview] = useState<PreviewOutcome | null>(null);
  const [problem, setProblem] = useState<Exclude<CostSaveOutcome, 'ok'> | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  const raising =
    Number(xCap) > data.xCapUsd ||
    Number(llmBudget) > data.llmBudgetUsd ||
    problem === 'password';
  const save = () =>
    saveCostAction(draftId, {
      xCapUsd: capValue(xCap, xEdited, data.xCustom, data.xCapUsd),
      llmBudgetUsd: capValue(
        llmBudget,
        llmEdited,
        data.llmCustom,
        data.llmBudgetUsd,
      ),
      pollIntervalMinutes: interval,
      password: raising && password !== '' ? password : null,
    }).catch(() => 'failed' as const);
  return (
    <form
      id={SETUP_FORM_ID}
      onSubmit={(event) => {
        event.preventDefault();
        const target = submitTarget(event, 'routes');
        startTransition(async () => {
          const outcome = await save();
          if (outcome !== 'ok') {
            setProblem(outcome);
            return;
          }
          router.push(setupUrl(draftId, target));
        });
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
          <div className="grid content-start gap-[7px]">
            <Label
              htmlFor="cost-interval"
              className="leading-normal font-medium"
            >
              Poll interval
            </Label>
            <select
              id="cost-interval"
              value={interval}
              disabled={!data.xReady}
              onChange={(event) => {
                setPollInterval(Number(event.target.value));
              }}
              className={SELECT_CLASS}
            >
              {X_POLL_INTERVAL_OPTIONS.some(
                (option) => option.minutes === data.pollIntervalMinutes,
              ) ? null : (
                <option value={data.pollIntervalMinutes}>
                  {`Every ${String(data.pollIntervalMinutes)} minutes`}
                </option>
              )}
              {X_POLL_INTERVAL_OPTIONS.map((option) => (
                <option key={option.minutes} value={option.minutes}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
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
                if (event.currentTarget.form?.reportValidity() !== true) return;
                startTransition(async () => {
                  const saved = await save();
                  if (saved !== 'ok') {
                    setProblem(saved);
                    return;
                  }
                  setProblem(null);
                  setPreview(
                    await previewXAction(draftId, true).catch(() => ({
                      status: 'failed' as const,
                    })),
                  );
                });
              }}
              className="mt-4 h-8 max-sm:h-11"
            >
              Run cost preview
            </Button>
            {preview?.status === 'ok' ? (
              <div className="mt-5 rounded-md bg-fill p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold">
                    Estimated {formatCents(preview.estimatedMonthlyCostUsd)} /
                    month{preview.lowerBound ? ' or more' : ''}
                  </h2>
                  <span className="rounded-sm bg-paper px-2 py-1 text-xs font-medium text-brand">
                    {preview.estimatedMonthlyCostUsd <= preview.capUsd
                      ? `Within ${formatCents(preview.capUsd)} cap`
                      : `Over the ${formatCents(preview.capUsd)} cap`}
                  </span>
                </div>
                <p className="mt-2.5 text-xs text-muted-foreground">
                  From one small sample of recent posts at the current price.
                  Real volume can change. Polling stops at the cap. The poll
                  interval changes how quickly posts arrive, not this estimate.
                </p>
              </div>
            ) : null}
          </>
        ) : (
          <p className="mt-5 text-muted-foreground">
            X isn’t connected, so it won’t poll. You can add it in Connections.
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
        {raising ? (
          <div className="mt-5 sm:max-w-sm">
            <SetupField
              id="cost-password"
              label="Admin password"
              help="Raising a cap needs the admin password."
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
            />
          </div>
        ) : null}
        <p className="mt-5 max-w-[65ch] text-pretty text-muted-foreground">
          You can skip the paid preview and keep the hard cap. Sources stay off
          until the final step.
        </p>
        {problem === null ? null : (
          <p role="alert" className="mt-3 text-xs text-danger">
            {COST_PROBLEMS[problem]}
          </p>
        )}
      </SetupCard>
      <WizardFooter
        step="cost"
        submitLabel={
          preview?.status === 'ok' ? 'Continue' : 'Continue without preview'
        }
        disabled={pending}
      />
    </form>
  );
}
