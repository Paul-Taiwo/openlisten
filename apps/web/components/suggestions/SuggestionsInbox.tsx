import Link from 'next/link';

import {
  SUGGESTIONS_READ_ONLY,
  SUGGESTIONS_REASON_ID,
} from '../../lib/constants.ts';
import { formatUsd } from '../../lib/format/formatUsd.ts';
import { plural } from '../../lib/format/plural.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type { SuggestionsData } from '../../lib/types.ts';
import { EmptyState } from '../EmptyState.tsx';
import { ScopeNote } from '../settings/ScopeNote.tsx';
import { Button } from '../ui/button.tsx';
import { SuggestionItem } from './SuggestionItem.tsx';

export function SuggestionsInbox({
  projectId,
  canDecide,
  data,
}: {
  projectId: string;
  canDecide: boolean;
  data: SuggestionsData;
}) {
  if (data.cards.length === 0)
    return (
      <EmptyState
        illustration="caught-up"
        title="You’re caught up"
        body="New suggestions arrive after the next weekly scan. Dismissed terms stay out of this inbox."
        action={
          <Button
            asChild
            variant="outline"
            className="h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
          >
            <Link href={settingsUrl(projectId, 'keywords')}>
              Review active keywords
            </Link>
          </Button>
        }
      />
    );
  return (
    <>
      {canDecide ? null : (
        <ScopeNote id={SUGGESTIONS_REASON_ID}>
          {SUGGESTIONS_READ_ONLY}
        </ScopeNote>
      )}
      <div className="mb-[21px] flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        <p>
          {plural(data.cards.length, 'suggestion', 'suggestions')} to review
        </p>
        {data.xSpend === null ? null : (
          <p>
            Current projected X spend:{' '}
            <b className="font-mono font-medium text-ink">
              {formatUsd(data.xSpend.projectedUsd)} /{' '}
              {formatUsd(data.xSpend.capUsd)}
            </b>
          </p>
        )}
      </div>
      <ul>
        {data.cards.map((card) => (
          <SuggestionItem
            key={card.id}
            projectId={projectId}
            canDecide={canDecide}
            card={card}
            xPolling={data.xPolling}
            worstCaseUsd={data.previewWorstCaseUsd}
          />
        ))}
      </ul>
      <p className="py-3 text-xs text-muted-foreground">
        Dismissed suggestions never return. Accepting a term changes future paid
        X queries.
      </p>
    </>
  );
}
