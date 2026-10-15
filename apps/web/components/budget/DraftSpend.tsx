import { cn } from 'cn';
import Link from 'next/link';

import {
  DRAFT_SPEND_NAMES,
  PERCENT_FULL,
  SETUP_PATH,
} from '../../lib/constants.ts';
import { budgetStatus } from '../../lib/budget/budgetStatus.ts';
import { formatCents } from '../../lib/format/formatCents.ts';
import { spendPercent } from '../../lib/shell/spendPercent.ts';
import type { BudgetCard } from '../../lib/types.ts';

export function DraftSpend({
  card,
  warningPercent,
}: {
  card: BudgetCard;
  warningPercent: number;
}) {
  const percent = Math.min(
    spendPercent(card.spentUsd, card.capUsd),
    PERCENT_FULL,
  );
  const status = budgetStatus(card, warningPercent);
  return (
    <section className="mb-8 rounded-lg bg-paper p-4 wide:p-6 dark:border">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg leading-[1.4] font-semibold">
          Unfinished setup · {DRAFT_SPEND_NAMES[card.provider]}
        </h2>
        <span
          className={cn(
            'rounded-sm bg-fill px-2 py-1 text-xs leading-[1.4] font-medium',
            status.tone,
          )}
        >
          {status.text}
        </span>
      </div>
      <p className="mt-3 font-mono text-xl">
        {formatCents(card.spentUsd)}
        <small className="ml-3 font-sans text-sm text-muted-foreground">
          of {formatCents(card.capUsd)} this month
        </small>
      </p>
      <div
        role="meter"
        aria-label={`Unfinished setup ${DRAFT_SPEND_NAMES[card.provider]}`}
        aria-valuemin={0}
        aria-valuemax={PERCENT_FULL}
        aria-valuenow={percent}
        aria-valuetext={`${formatCents(card.spentUsd)} of ${formatCents(card.capUsd)}`}
        className="mt-4 mb-3 h-(--meter-height) rounded-md bg-fill"
      >
        <span
          className={cn('block h-full rounded-md', status.meter)}
          style={{ width: `${String(percent)}%` }}
        />
      </div>
      <Link
        href={SETUP_PATH}
        className="inline-flex h-7 items-center text-xs font-medium text-brand"
      >
        Resume setup
      </Link>
    </section>
  );
}
