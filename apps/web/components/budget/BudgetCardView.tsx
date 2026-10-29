import { cn } from 'cn';

import {
  BUDGET_NAMES,
  CAPS_REASON_ID,
  PERCENT_FULL,
  BUDGET_COPY,
} from '../../lib/constants.ts';
import { budgetStatus } from '../../lib/budget/budgetStatus.ts';
import { formatCents } from '../../lib/format/formatCents.ts';
import { formatDate } from '../../lib/format/formatDate.ts';
import { spendPercent } from '../../lib/shell/spendPercent.ts';
import type { BudgetCard } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { EditCapDialog } from './EditCapDialog.tsx';

export function BudgetCardView({
  projectId,
  card,
  now,
  resetsOn,
  warningPercent,
  canEdit,
}: {
  projectId: string;
  card: BudgetCard;
  now: Date;
  resetsOn: Date;
  warningPercent: number;
  canEdit: boolean;
}) {
  const percent = spendPercent(card.spentUsd, card.capUsd);
  const name = BUDGET_NAMES[card.provider];
  const status = budgetStatus(card, warningPercent);
  return (
    <section className="budget-card">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg leading-[1.4] font-semibold">{name}</h2>
        <span
          className={cn(
            'rounded-sm bg-fill px-2 py-1 text-xs leading-[1.4] font-medium',
            status.tone,
          )}
        >
          {status.text}
        </span>
      </div>
      <div className="mt-6 mb-1 font-mono text-3xl">
        {formatCents(card.spentUsd)}
        <small className="ml-5 font-sans text-sm text-muted-foreground">
          of {formatCents(card.capUsd)} this month
        </small>
      </div>
      <p className="text-xs text-muted-foreground">
        {formatDate(now, 'UTC', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })}{' '}
        · {String(Math.round(percent))}% used
      </p>
      {card.requestedUsd === null ? null : (
        <p className="text-xs text-muted-foreground">
          Saved as {formatCents(card.requestedUsd)}. The admin limit holds it at{' '}
          {formatCents(card.capUsd)}.
        </p>
      )}
      <div
        role="meter"
        aria-label={`${name} monthly spend`}
        aria-valuemin={0}
        aria-valuemax={PERCENT_FULL}
        aria-valuenow={Math.min(percent, PERCENT_FULL)}
        aria-valuetext={`${formatCents(card.spentUsd)} of ${formatCents(card.capUsd)}`}
        className="mt-6 mb-3 h-(--meter-height) rounded-md bg-fill"
      >
        <span
          className={cn('block h-full rounded-md', status.meter)}
          style={{ width: `${String(Math.min(percent, PERCENT_FULL))}%` }}
        />
      </div>
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="text-muted-foreground">
          {formatCents(Math.max(0, card.capUsd - card.spentUsd))} remaining
        </span>
        {canEdit ? (
          <EditCapDialog
            projectId={projectId}
            provider={card.provider}
            capUsd={card.capUsd}
            requestedUsd={card.requestedUsd}
            defaultCapUsd={card.defaultCapUsd}
            custom={card.custom}
            spentUsd={card.spentUsd}
          />
        ) : (
          <Button
            variant="ghost"
            disabled
            aria-describedby={CAPS_REASON_ID}
            className="h-7 px-0 text-brand hover:bg-transparent"
          >
            Edit cap
          </Button>
        )}
      </div>
      <dl className="mt-6 mb-[13px] grid grid-cols-2 gap-4">
        <div>
          <dt className="text-xs text-muted-foreground">
            Month-end projection
          </dt>
          <dd className="mt-1 text-base">{formatCents(card.projectedUsd)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Resets</dt>
          <dd className="mt-1 text-base">
            {formatDate(resetsOn, 'UTC', { day: 'numeric', month: 'long' })} ·
            UTC
          </dd>
        </div>
      </dl>
      {card.estimatedUsd > 0 ? (
        <p className="text-xs text-muted-foreground">
          {BUDGET_COPY.estimated(formatCents(card.estimatedUsd))}
        </p>
      ) : null}
      {card.reservedUsd > 0 ? (
        <p className="text-xs text-muted-foreground">
          {BUDGET_COPY.reserved(formatCents(card.reservedUsd))}
        </p>
      ) : null}
    </section>
  );
}
