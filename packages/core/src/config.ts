import { z } from 'zod';

import {
  HN_MAX_HITS_PER_PAGE,
  LLM_EFFORTS,
  LLM_PROVIDERS,
  LOG_FORMATS,
  LOG_LEVELS,
  MAX_TIMER_MS,
  GITHUB_MAX_PAGE_SIZE,
  GITHUB_MIN_BACKOFF_MS,
  BLUESKY_MAX_PAGE_SIZE,
  MAX_POLL_INTERVAL_MINUTES,
  MIN_POLL_INTERVAL_MINUTES,
  X_MAX_PAGE_SIZE,
  REDDIT_MAX_PAGE_SIZE,
  X_MIN_PAGE_SIZE,
  X_RECENT_SEARCH_MINUTES,
} from './constants.ts';
import { httpsOriginSchema } from './schemas.ts';

const optionalSourceCredential = z
  .string()
  .trim()
  .transform((value) => value || undefined)
  .optional();

const optionalPrice = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.coerce.number().nonnegative().optional(),
);

const configSchema = z.object({
  DATABASE_URL: z.url({ error: 'is not a valid URL' }),
  REDIS_URL: z.url({ error: 'is not a valid URL' }),
  HN_HITS_PER_PAGE: z.coerce
    .number()
    .int()
    .min(1)
    .max(HN_MAX_HITS_PER_PAGE)
    .default(100),
  HN_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(10_000),
  HN_INITIAL_LOOKBACK_HOURS: z.coerce.number().int().positive().default(24),
  X_BEARER_TOKEN: optionalSourceCredential,
  X_MONTHLY_CAP_USD: z.coerce.number().nonnegative().default(10),
  X_PRICE_PER_POST_READ: z.coerce.number().nonnegative().default(0.005),
  X_PRICE_PER_USER_READ: z.coerce.number().nonnegative().default(0.01),
  X_POLL_INTERVAL_MINUTES: z.coerce
    .number()
    .int()
    .min(MIN_POLL_INTERVAL_MINUTES)
    .max(MAX_POLL_INTERVAL_MINUTES)
    .default(30),
  X_INITIAL_LOOKBACK_HOURS: z.coerce.number().int().positive().default(24),
  X_SURGE_POLL_INTERVAL_MINUTES: z.coerce
    .number()
    .int()
    .min(MIN_POLL_INTERVAL_MINUTES)
    .max(MAX_POLL_INTERVAL_MINUTES)
    .default(MIN_POLL_INTERVAL_MINUTES),
  X_MAX_RESULTS: z.coerce
    .number()
    .int()
    .min(X_MIN_PAGE_SIZE)
    .max(X_MAX_PAGE_SIZE)
    .default(X_MAX_PAGE_SIZE),
  X_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(10_000),
  X_PREVIEW_MAX_RESULTS: z.coerce
    .number()
    .int()
    .min(X_MIN_PAGE_SIZE)
    .max(X_MAX_PAGE_SIZE)
    .default(X_MIN_PAGE_SIZE),
  X_PREVIEW_SAMPLE_MINUTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(X_RECENT_SEARCH_MINUTES)
    .default(60),
  X_PREVIEW_CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  X_QUERY_LANGUAGES: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((code) => code.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().regex(/^[a-z]{2,3}$/))),
  LLM_PROVIDER: z.enum(LLM_PROVIDERS).default('ollama'),
  LLM_MODEL: optionalSourceCredential,
  OPENAI_API_KEY: optionalSourceCredential,
  ANTHROPIC_API_KEY: optionalSourceCredential,
  OLLAMA_BASE_URL: z.url().default('http://localhost:11434/v1'),
  LLM_PRICE_INPUT_PER_MTOK: optionalPrice,
  LLM_PRICE_OUTPUT_PER_MTOK: optionalPrice,
  LLM_EFFORT: z.enum(LLM_EFFORTS).default('low'),
  LLM_MAX_OUTPUT_TOKENS: z.coerce
    .number()
    .int()
    .min(256)
    .max(64_000)
    .default(8000),
  LLM_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(120_000),
  CLASSIFY_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(2),
  LLM_MONTHLY_BUDGET_USD: z.coerce.number().nonnegative().default(5),
  BUDGET_WARNING_PERCENT: z.coerce.number().int().min(1).max(100).default(80),
  REDDIT_CLIENT_ID: optionalSourceCredential,
  REDDIT_CLIENT_SECRET: optionalSourceCredential,
  REDDIT_USERNAME: optionalSourceCredential,
  REDDIT_PASSWORD: optionalSourceCredential,
  REDDIT_USER_AGENT: optionalSourceCredential,
  REDDIT_PAGE_SIZE: z.coerce
    .number()
    .int()
    .min(1)
    .max(REDDIT_MAX_PAGE_SIZE)
    .default(REDDIT_MAX_PAGE_SIZE),
  REDDIT_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(10_000),
  REDDIT_INITIAL_LOOKBACK_HOURS: z.coerce.number().int().positive().default(24),
  REDDIT_MAX_WAIT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(60_000),
  REDDIT_RETRY_ATTEMPTS: z.coerce.number().int().nonnegative().default(2),
  REGION_PACKS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((code) => code.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().regex(/^[a-z]{2,8}$/))),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  LOG_FORMAT: z.enum(LOG_FORMATS).default('json'),
  WORKER_POLL_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(4),
  POLL_JOB_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  POLL_BACKOFF_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(30_000),
  POLL_LOCK_SECONDS: z.coerce.number().int().positive().default(900),
  SCHEDULE_SYNC_SECONDS: z.coerce.number().int().positive().default(60),
  ALERTS_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(50),
  CLASSIFY_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
  SEARCH_OVERLAP_MINUTES: z.coerce.number().int().nonnegative().default(15),
  RSS_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(10_000),
  LOBSTERS_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(10_000),
  GITHUB_TOKEN: optionalSourceCredential,
  GITHUB_PAGE_SIZE: z.coerce
    .number()
    .int()
    .min(1)
    .max(GITHUB_MAX_PAGE_SIZE)
    .default(100),
  GITHUB_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(10_000),
  GITHUB_INITIAL_LOOKBACK_HOURS: z.coerce.number().int().positive().default(24),
  GITHUB_RETRY_ATTEMPTS: z.coerce.number().int().nonnegative().default(2),
  GITHUB_BACKOFF_MS: z.coerce
    .number()
    .int()
    .min(GITHUB_MIN_BACKOFF_MS)
    .max(MAX_TIMER_MS)
    .default(GITHUB_MIN_BACKOFF_MS),
  GITHUB_MAX_BACKOFF_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(300_000),
  BLUESKY_HANDLE: optionalSourceCredential,
  BLUESKY_APP_PASSWORD: optionalSourceCredential,
  BLUESKY_SERVICE_URL: httpsOriginSchema.default('https://bsky.social'),
  BLUESKY_PAGE_SIZE: z.coerce
    .number()
    .int()
    .min(1)
    .max(BLUESKY_MAX_PAGE_SIZE)
    .default(100),
  BLUESKY_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(10_000),
  BLUESKY_INITIAL_LOOKBACK_HOURS: z.coerce
    .number()
    .int()
    .positive()
    .default(24),
});

export type Config = z.infer<typeof configSchema>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const result = configSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const name = issue.path.join('.');
      return source[name] === undefined
        ? `${name} is missing`
        : `${name} ${issue.message}`;
    });
    throw new Error(`Invalid configuration: ${problems.join(', ')}`);
  }
  return result.data;
}
