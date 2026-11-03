import { X_HANDLE_PATTERN, type PlanLimits } from '@openlisten/core';
import { KEYWORD_TERM_MAX_LENGTH, KEYWORD_TERM_PATTERN } from '@openlisten/llm';

import type { TermRules } from '../types.ts';

export function termRules(plan: PlanLimits | null): TermRules {
  return {
    maxKeywords: plan === null ? null : plan.maxKeywords,
    termPattern: KEYWORD_TERM_PATTERN.source,
    handlePattern: `^@${X_HANDLE_PATTERN}$`,
    maxLength: KEYWORD_TERM_MAX_LENGTH,
  };
}
