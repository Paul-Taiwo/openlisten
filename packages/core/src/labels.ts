export const CORE_LABELS = [
  'bug',
  'feature_request',
  'complaint',
  'question',
  'lead',
  'praise',
  'competitor_mention',
  'other',
] as const;

export type CoreLabel = (typeof CORE_LABELS)[number];

export const SENTIMENTS = ['positive', 'neutral', 'negative', 'angry'] as const;

export type Sentiment = (typeof SENTIMENTS)[number];
