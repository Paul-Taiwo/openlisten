import type { PlanLimits } from '@openlisten/core';

export function overKeywordLimit(
  plan: PlanLimits | null,
  proposed: readonly string[],
  current: readonly string[] = [],
): boolean {
  if (plan === null || proposed.length <= plan.maxKeywords) return false;
  const kept = new Set(current.map((term) => term.toLowerCase()));
  return proposed.some((term) => !kept.has(term.toLowerCase()));
}
