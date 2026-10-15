import { X_HANDLE_PATTERN } from '@openlisten/core';
import { KEYWORD_TERM_MAX_LENGTH, KEYWORD_TERM_PATTERN } from '@openlisten/llm';

import type { TermRules } from '../types.ts';

export function termRules(): TermRules {
  return {
    termPattern: KEYWORD_TERM_PATTERN.source,
    handlePattern: `^@${X_HANDLE_PATTERN}$`,
    maxLength: KEYWORD_TERM_MAX_LENGTH,
  };
}
