import { PERCENT_FULL } from '../constants.ts';

export function spendPercent(spentUsd: number, capUsd: number): number {
  if (capUsd === 0) return PERCENT_FULL;
  return Math.min(PERCENT_FULL, (spentUsd / capUsd) * PERCENT_FULL);
}
