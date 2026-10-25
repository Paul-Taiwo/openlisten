'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';

import { SUGGESTION_PROBLEMS } from '../../lib/constants.ts';
import { acceptSuggestionAction } from '../../lib/suggestions/actions/acceptSuggestionAction.ts';
import type {
  ProjectChange,
  SuggestionCard,
  SuggestionOutcome,
} from '../../lib/types.ts';
import { XQueryPanel } from '../settings/XQueryPanel.tsx';
import { useToast } from '../toast/useToast.ts';
import { Button } from '../ui/button.tsx';
import { InboxDialog } from './InboxDialog.tsx';

export function AcceptSuggestionDialog({
  projectId,
  card,
  xPolling,
  worstCaseUsd,
}: {
  projectId: string;
  card: SuggestionCard;
  xPolling: boolean;
  worstCaseUsd: number | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<SuggestionOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const change = useMemo<ProjectChange>(
    () => ({ kind: 'term', term: card.term }),
    [card.term],
  );
  return (
    <InboxDialog
      title={`Add “${card.term}”`}
      open={open}
      onOpenChange={(next) => {
        setOutcome(null);
        setOpen(next);
      }}
      trigger={
        <Button
          variant="outline"
          className="h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
        >
          Review and add
        </Button>
      }
    >
      <p className="text-muted-foreground">
        Add this term to future searches for this project. The cap still
        applies.
      </p>
      {xPolling && worstCaseUsd !== null ? (
        <XQueryPanel
          projectId={projectId}
          change={change}
          worstCaseUsd={worstCaseUsd}
        />
      ) : null}
      {outcome === null || outcome === 'ok' ? null : (
        <p role="alert" className="mt-4 text-xs text-danger">
          {SUGGESTION_PROBLEMS[outcome]}
        </p>
      )}
      <div className="mt-6 flex justify-end">
        <Button
          type="button"
          disabled={pending}
          onClick={() => {
            startTransition(async () => {
              const result = await acceptSuggestionAction(
                projectId,
                card.id,
              ).catch(() => 'failed' as const);
              setOutcome(result);
              if (result === 'ok') {
                setOpen(false);
                toast(`Added “${card.term}” to keywords.`, 'success');
              }
              if (result === 'ok' || result === 'resolved') router.refresh();
            });
          }}
          className="h-8 max-sm:h-11"
        >
          {pending ? 'Adding…' : 'Add keyword'}
        </Button>
      </div>
    </InboxDialog>
  );
}
