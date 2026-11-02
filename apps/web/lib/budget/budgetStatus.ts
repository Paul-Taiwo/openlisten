import type { BudgetCard, BudgetStatusView } from '../types.ts';

export function budgetStatus(
  card: BudgetCard,
  warningPercent: number,
): BudgetStatusView {
  const within = {
    text: 'Within cap',
    tone: 'text-brand',
    meter: 'bg-primary',
  };
  if (card.local) return { ...within, text: 'Local · no API charge' };
  if (card.exhausted)
    return { text: 'Paused', tone: 'text-danger', meter: 'bg-danger' };
  if (card.warning)
    return {
      text: `${String(warningPercent)}% warning`,
      tone: 'text-(--warning)',
      meter: 'bg-(--warning)',
    };
  return within;
}
