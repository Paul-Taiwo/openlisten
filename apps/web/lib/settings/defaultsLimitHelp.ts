import { MAX_POLL_INTERVAL_MINUTES, type AdminLimits } from '@openlisten/core';

import type { DefaultsKey } from '../types.ts';

export function defaultsLimitHelp(
  limits: AdminLimits,
): Partial<Record<DefaultsKey, string>> {
  const interval = `Admin limit: ${String(limits.POLL_INTERVAL_FLOOR_MINUTES)} to ${String(MAX_POLL_INTERVAL_MINUTES)} minutes.`;
  return {
    X_MONTHLY_CAP_USD: `Admin limit: $${String(limits.X_MONTHLY_CAP_MAX_USD)} a month.`,
    LLM_MONTHLY_BUDGET_USD: `Admin limit: $${String(limits.LLM_MONTHLY_BUDGET_MAX_USD)} a month.`,
    X_POLL_INTERVAL_MINUTES: interval,
    POLL_INTERVAL_MINUTES: interval,
    X_SURGE_POLL_INTERVAL_MINUTES: interval,
    BRIEF_MAX_MENTIONS: `Admin limit: ${String(limits.BRIEF_MAX_MENTIONS_LIMIT)}.`,
    BRIEF_LOOKBACK_DAYS: `Days. Admin limit: ${String(limits.BRIEF_LOOKBACK_DAYS_LIMIT)}.`,
    SUGGEST_MAX_POSTS: `Admin limit: ${String(limits.SUGGEST_MAX_POSTS_LIMIT)}.`,
    SUGGEST_POST_CHARS: `Admin limit: ${String(limits.SUGGEST_POST_CHARS_LIMIT)}.`,
    SUGGEST_MAX_TERMS: `Admin limit: ${String(limits.SUGGEST_MAX_TERMS_LIMIT)}.`,
    X_PREVIEW_MAX_RESULTS: `Admin limit: ${String(limits.X_PREVIEW_MAX_RESULTS_LIMIT)}.`,
    X_PREVIEW_SAMPLE_MINUTES: `Minutes. Admin limit: ${String(limits.X_PREVIEW_SAMPLE_MINUTES_LIMIT)}.`,
  };
}
