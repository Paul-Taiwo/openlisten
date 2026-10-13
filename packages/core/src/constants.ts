export const MAX_TIMER_MS = 2_147_483_647;
export const MAX_DATE_SECONDS = 8_640_000_000_000;
export const HN_MAX_HITS_PER_PAGE = 1000;
export const SECONDS_PER_MINUTE = 60;
export const SECONDS_PER_HOUR = 3600;
export const SOURCE_USER_AGENT = 'openlisten';

export const GITHUB_MAX_PAGE_SIZE = 100;
export const GITHUB_MAX_SEARCH_RESULTS = 1000;
export const BLUESKY_MAX_PAGE_SIZE = 100;
export const GITHUB_MIN_BACKOFF_MS = 60_000;
export const MIN_POLL_INTERVAL_MINUTES = 5;
export const MAX_POLL_INTERVAL_MINUTES = 1440;
export const X_MIN_PAGE_SIZE = 10;
export const X_MAX_PAGE_SIZE = 100;
export const X_RECENT_SEARCH_MINUTES = 10_080;
export const REDDIT_MAX_PAGE_SIZE = 100;
export const LOG_LEVELS = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
export const LOG_FORMATS = ['json', 'pretty'] as const;
export type LogFormat = (typeof LOG_FORMATS)[number];
export const LLM_PROVIDERS = ['openai', 'anthropic', 'ollama'] as const;
export type LlmProviderName = (typeof LLM_PROVIDERS)[number];
export const LLM_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type LlmEffort = (typeof LLM_EFFORTS)[number];
