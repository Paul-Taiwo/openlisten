'use client';

import { useEffect, useState, useTransition } from 'react';

import { previewXAction } from '../../lib/cost/actions/previewXAction.ts';
import {
  CHECKBOX_CLASS,
  PREVIEW_PROBLEMS,
  QUERY_CHECK_DEBOUNCE_MS,
  X_QUERY_REJECTED,
} from '../../lib/constants.ts';
import { formatCents } from '../../lib/format/formatCents.ts';
import { xQueryAction } from '../../lib/settings/actions/xQueryAction.ts';
import type {
  PreviewOutcome,
  ProjectChange,
  XQueryState,
} from '../../lib/types.ts';
import { PreviewEstimate } from '../setup/PreviewEstimate.tsx';
import { Button } from '../ui/button.tsx';

export function XQueryPanel({
  projectId,
  change,
  worstCaseUsd,
}: {
  projectId: string;
  change: ProjectChange;
  worstCaseUsd: number;
}) {
  const [query, setQuery] = useState<{
    change: ProjectChange;
    state: XQueryState;
  } | null>(null);
  const [preview, setPreview] = useState<{
    change: ProjectChange;
    outcome: PreviewOutcome;
  } | null>(null);
  const [consent, setConsent] = useState(false);
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    const timer = setTimeout(() => {
      void xQueryAction(projectId, change)
        .catch(() => ({ status: 'off' as const }))
        .then((state) => {
          setQuery({ change, state });
        });
    }, QUERY_CHECK_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [projectId, change]);
  const current = query?.change === change ? query.state : null;
  const outcome = preview?.change === change ? preview.outcome : null;
  if (current?.status === 'off') return null;
  return (
    <section className="mt-6 border-t pt-6">
      <h2 className="settings-heading">X query</h2>
      <p className="settings-lead">
        Changes apply to future polls. Earlier posts aren’t backfilled for new
        keywords.
      </p>
      {current === null ? (
        <p aria-live="polite" className="text-xs text-muted-foreground">
          Checking…
        </p>
      ) : current.status === 'ok' ? (
        <code className="block rounded-md bg-fill p-3 text-xs break-words">
          {current.query}
        </code>
      ) : (
        <p role="alert" className="text-xs text-danger">
          {X_QUERY_REJECTED}
        </p>
      )}
      <label className="mt-3.5 flex items-center gap-2">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => {
            setConsent(event.target.checked);
          }}
          className={CHECKBOX_CLASS}
        />
        Allow one paid X sample, up to {formatCents(worstCaseUsd)}, within my
        cap
      </label>
      <Button
        type="button"
        variant="outline"
        disabled={!consent || pending || current?.status !== 'ok'}
        onClick={() => {
          startTransition(async () => {
            setPreview({
              change,
              outcome: await previewXAction(projectId, true, change).catch(
                () => ({ status: 'failed' as const }),
              ),
            });
          });
        }}
        className="mt-4 h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
      >
        Run cost preview
      </Button>
      {outcome === null ? null : outcome.status === 'ok' ? (
        <PreviewEstimate preview={outcome} />
      ) : (
        <p role="alert" className="mt-3 text-xs text-danger">
          {PREVIEW_PROBLEMS[outcome.status]}
        </p>
      )}
    </section>
  );
}
