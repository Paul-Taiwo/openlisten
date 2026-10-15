import { formatDate } from '../../lib/format/formatDate.ts';
import { suggestionKind } from '../../lib/suggestions/suggestionKind.ts';
import { suggestionReason } from '../../lib/suggestions/suggestionReason.ts';
import type { SuggestionCard } from '../../lib/types.ts';
import { AcceptSuggestionDialog } from './AcceptSuggestionDialog.tsx';
import { DismissSuggestionDialog } from './DismissSuggestionDialog.tsx';
import { EvidenceDialog } from './EvidenceDialog.tsx';

export function SuggestionItem({
  projectId,
  card,
  xPolling,
  worstCaseUsd,
}: {
  projectId: string;
  card: SuggestionCard;
  xPolling: boolean;
  worstCaseUsd: number;
}) {
  return (
    <li className="flex gap-4 border-b bg-paper p-6 max-sm:flex-col max-sm:p-4 dark:bg-transparent">
      <div className="grow">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg leading-[1.4] font-semibold break-all">
            {card.term}
          </h2>
          <span className="tag">{suggestionKind(card.term, card.group)}</span>
        </div>
        <p className="mt-2 leading-[1.6] text-muted-foreground">
          {suggestionReason(card)}
          {card.suggestedAt === null
            ? null
            : ` Suggested ${formatDate(new Date(card.suggestedAt), 'UTC', {
                day: 'numeric',
                month: 'long',
              })}.`}
        </p>
        {card.evidenceCount === 0 ? null : (
          <EvidenceDialog projectId={projectId} card={card} />
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <AcceptSuggestionDialog
            projectId={projectId}
            card={card}
            xPolling={xPolling}
            worstCaseUsd={worstCaseUsd}
          />
          <DismissSuggestionDialog projectId={projectId} card={card} />
        </div>
      </div>
      <p className="w-[122px] shrink-0 text-right text-xs font-medium text-muted-foreground max-sm:w-auto">
        Extra X cost not estimated
      </p>
    </li>
  );
}
