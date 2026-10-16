import {
  MAX_POLL_INTERVAL_MINUTES,
  type OperatorLimits,
} from '@openlisten/core';

import type { DefaultsKey } from '../types.ts';

export function defaultsLimitHelp(
  limits: OperatorLimits,
): Partial<Record<DefaultsKey, string>> {
  const interval = `Instance limit: ${String(limits.POLL_INTERVAL_FLOOR_MINUTES)} to ${String(MAX_POLL_INTERVAL_MINUTES)} minutes.`;
  return {
    X_MONTHLY_CAP_USD: `Instance limit: $${String(limits.X_MONTHLY_CAP_MAX_USD)} a month.`,
    LLM_MONTHLY_BUDGET_USD: `Instance limit: $${String(limits.LLM_MONTHLY_BUDGET_MAX_USD)} a month.`,
    X_POLL_INTERVAL_MINUTES: interval,
    POLL_INTERVAL_MINUTES: interval,
    X_SURGE_POLL_INTERVAL_MINUTES: interval,
    BRIEF_MAX_MENTIONS: `Instance limit: ${String(limits.BRIEF_MAX_MENTIONS_LIMIT)}.`,
    BRIEF_LOOKBACK_DAYS: `Days. Instance limit: ${String(limits.BRIEF_LOOKBACK_DAYS_LIMIT)}.`,
    SUGGEST_MAX_POSTS: `Instance limit: ${String(limits.SUGGEST_MAX_POSTS_LIMIT)}.`,
    SUGGEST_POST_CHARS: `Instance limit: ${String(limits.SUGGEST_POST_CHARS_LIMIT)}.`,
    SUGGEST_MAX_TERMS: `Instance limit: ${String(limits.SUGGEST_MAX_TERMS_LIMIT)}.`,
    X_PREVIEW_MAX_RESULTS: `Instance limit: ${String(limits.X_PREVIEW_MAX_RESULTS_LIMIT)}.`,
    X_PREVIEW_SAMPLE_MINUTES: `Minutes. Instance limit: ${String(limits.X_PREVIEW_SAMPLE_MINUTES_LIMIT)}.`,
  };
}
