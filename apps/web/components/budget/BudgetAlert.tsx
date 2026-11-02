import { cn } from 'cn';

import { BUDGET_NAMES } from '../../lib/constants.ts';
import { formatCents } from '../../lib/format/formatCents.ts';
import { spendPercent } from '../../lib/shell/spendPercent.ts';
import type { BudgetCard } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';

export function BudgetAlert({ card }: { card: BudgetCard }) {
  const name = BUDGET_NAMES[card.provider];
  const stopped = card.exhausted;
  return (
    <div
      role={stopped ? 'alert' : 'status'}
      className={cn(
        'mb-6 flex items-start gap-3 rounded-md bg-fill px-6 py-4',
        stopped ? 'text-danger' : 'text-(--warning)',
      )}
    >
      <Icon name={stopped ? 'warning' : 'bell'} className="mt-0.5" />
      <div>
        <b className="font-semibold">
          {stopped
            ? `${name} requests are paused`
            : `${name} has used ${String(Math.round(spendPercent(card.spentUsd, card.capUsd)))}% of its monthly cap`}
        </b>
        <p className="mt-1">
          {stopped
            ? `The ${formatCents(card.capUsd)} cap has been reached. Other sources keep listening. Raise the cap with Edit cap or wait for the UTC month to reset.`
            : `The current pace projects ${formatCents(card.projectedUsd)} against a ${formatCents(card.capUsd)} cap. ${name} stops at the cap.`}
        </p>
      </div>
    </div>
  );
}
