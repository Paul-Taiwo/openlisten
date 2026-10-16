import type { Config, OperatorLimits } from '../types.ts';

export function sourceInterval(
  type: string,
  stored: number | null,
  config: Config,
  limits: OperatorLimits,
): number {
  const fallback =
    type === 'x'
      ? config.X_POLL_INTERVAL_MINUTES
      : config.POLL_INTERVAL_MINUTES;
  return Math.max(stored ?? fallback, limits.POLL_INTERVAL_FLOOR_MINUTES);
}
