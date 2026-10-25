import type { Config, AdminLimits } from '../types.ts';

export function sourceInterval(
  type: string,
  stored: number | null,
  config: Config,
  limits: AdminLimits,
): number {
  const fallback =
    type === 'x'
      ? config.X_POLL_INTERVAL_MINUTES
      : config.POLL_INTERVAL_MINUTES;
  return Math.max(stored ?? fallback, limits.POLL_INTERVAL_FLOOR_MINUTES);
}
