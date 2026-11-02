'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';

import { SOURCE_NAMES, SOURCE_TYPES } from '../../lib/constants.ts';
import { formatDate } from '../../lib/format/formatDate.ts';
import { suggestionEvidenceAction } from '../../lib/suggestions/actions/suggestionEvidenceAction.ts';
import type { EvidenceOutcome, SuggestionCard } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { InboxDialog } from './InboxDialog.tsx';

export function EvidenceDialog({
  projectId,
  card,
}: {
  projectId: string;
  card: SuggestionCard;
}) {
  const [open, setOpen] = useState(false);
  const [evidence, setEvidence] = useState<EvidenceOutcome | null>(null);
  const [loading, startTransition] = useTransition();
  const sourceName = (type: string) => {
    const known = SOURCE_TYPES.find((source) => source === type);
    return known === undefined ? type : SOURCE_NAMES[known];
  };
  return (
    <InboxDialog
      title={`Source mentions for “${card.term}”`}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) return;
        startTransition(async () => {
          setEvidence(
            await suggestionEvidenceAction(projectId, card.id).catch(() => ({
              status: 'missing' as const,
            })),
          );
        });
      }}
      trigger={
        <Button
          variant="ghost"
          className="h-7 w-fit px-0 text-brand hover:bg-transparent max-sm:h-11"
        >
          View source mentions
        </Button>
      }
    >
      {loading || evidence === null ? (
        <p aria-live="polite" className="text-muted-foreground">
          Loading…
        </p>
      ) : evidence.status === 'missing' ? (
        <p role="alert" className="text-danger">
          These mentions couldn’t be loaded. Close this and try again.
        </p>
      ) : evidence.mentions.length === 0 ? (
        <p className="text-muted-foreground">No source mentions recorded.</p>
      ) : (
        <ul className="grid gap-4">
          {evidence.mentions.map((mention) => (
            <li key={mention.id} className="border-b pb-4 last:border-b-0">
              <p className="text-xs text-muted-foreground">
                {[
                  mention.author,
                  sourceName(mention.sourceType),
                  formatDate(new Date(mention.createdAt), 'UTC', {
                    day: 'numeric',
                    month: 'short',
                  }),
                ]
                  .filter((part) => part !== null)
                  .join(' · ')}
              </p>
              <p className="mt-1 break-words">{mention.excerpt}</p>
              <Link
                href={mention.href}
                className="mt-1 inline-block text-xs font-medium text-brand"
              >
                Open in feed
              </Link>
            </li>
          ))}
        </ul>
      )}
    </InboxDialog>
  );
}
