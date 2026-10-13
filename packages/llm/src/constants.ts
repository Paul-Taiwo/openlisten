import type { CoreLabel } from '@openlisten/core';

export const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-5';
export const SAME_PRICE_FALLBACK_MODELS = new Set(['claude-sonnet-5-5']);
export const OLLAMA_PLACEHOLDER_KEY = 'ollama';
export const REQUEST_TIMEOUT_STATUS = 408;
export const CORE_LABEL_MEANINGS: Record<CoreLabel, string> = {
  bug: 'Something is broken or erroring',
  feature_request: 'Asks for something the product does not do',
  complaint: 'Unhappy about price, support or experience (not a specific bug)',
  question: 'Asks how to do something',
  lead: 'Signals buying intent or is looking for a tool like this',
  praise: 'Positive feedback, testimonial material',
  competitor_mention: 'Talks about a competitor in a relevant way',
  other: 'Relevant but none of the above',
};
export const MAX_ATTEMPTS = 2;
export const SUMMARY_MAX_LENGTH = 280;
