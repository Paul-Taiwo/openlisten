import type { CostData } from '../types.ts';
import { pollLabel } from './pollLabel.ts';

export function xDetail(cost: CostData): string {
  if (cost.xReady) return `X ${pollLabel(cost.pollIntervalMinutes)}`;
  if (cost.xChosen)
    return 'X stays off: its token is missing. You can turn it on later in Settings.';
  return 'X isn’t connected, so it won’t poll';
}
