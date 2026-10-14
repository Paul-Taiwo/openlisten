export function effectiveCap(
  envCapUsd: number,
  capOverrideUsd: number | null,
): number {
  if (capOverrideUsd === null) return envCapUsd;
  return Math.min(envCapUsd, capOverrideUsd);
}
