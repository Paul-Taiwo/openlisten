import type { PlanLimits } from '@openlisten/core';

export function overKeywordLimit(
  plan: PlanLimits | null,
  keywords: readonly string[],
): boolean {
  return plan !== null && keywords.length > plan.maxKeywords;
}
