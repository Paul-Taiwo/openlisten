'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { SUGGESTION_PROBLEMS } from '../../lib/constants.ts';
import { dismissSuggestionAction } from '../../lib/suggestions/actions/dismissSuggestionAction.ts';
import type { SuggestionCard, SuggestionOutcome } from '../../lib/types.ts';
import { useToast } from '../toast/useToast.ts';
import { Button } from '../ui/button.tsx';
import { InboxDialog } from './InboxDialog.tsx';

export function DismissSuggestionDialog({
  projectId,
  card,
}: {
  projectId: string;
  card: SuggestionCard;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<SuggestionOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <InboxDialog
      title={`Dismiss “${card.term}” permanently`}
      open={open}
      onOpenChange={(next) => {
        setOutcome(null);
        setOpen(next);
      }}
      trigger={
        <Button variant="ghost" className="h-8 max-sm:h-11">
          Dismiss permanently
        </Button>
      }
    >
      <p className="text-muted-foreground">
        This suggestion won’t return to your inbox. Your active keywords won’t
        change.
      </p>
      {outcome === null || outcome === 'ok' ? null : (
        <p role="alert" className="mt-4 text-xs text-danger">
          {SUGGESTION_PROBLEMS[outcome]}
        </p>
      )}
      <div className="mt-6 flex justify-end">
        <Button
          type="button"
          variant="destructive"
          disabled={pending}
          onClick={() => {
            startTransition(async () => {
              const result = await dismissSuggestionAction(
                projectId,
                card.id,
              ).catch(() => 'failed' as const);
              setOutcome(result);
              if (result === 'ok') {
                setOpen(false);
                toast(`Dismissed “${card.term}”.`, 'success');
              }
              if (result === 'ok' || result === 'resolved') router.refresh();
            });
          }}
          className="h-8 max-sm:h-11"
        >
          Dismiss suggestion
        </Button>
      </div>
    </InboxDialog>
  );
}
