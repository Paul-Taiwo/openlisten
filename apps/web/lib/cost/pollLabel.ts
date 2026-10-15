import { X_POLL_INTERVAL_OPTIONS } from '../constants.ts';

export function pollLabel(minutes: number): string {
  const option = X_POLL_INTERVAL_OPTIONS.find(
    (candidate) => candidate.minutes === minutes,
  );
  return (option?.label ?? `Every ${String(minutes)} minutes`).toLowerCase();
}
