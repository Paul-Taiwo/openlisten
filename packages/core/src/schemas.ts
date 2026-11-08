import { z } from 'zod';

import {
  LINEAR_MUTATION_OPERATIONS,
  LINEAR_PAYLOAD_VERSION,
  LINEAR_READ_OPERATIONS,
  LINEAR_REQUEST_OPERATIONS,
  LINEAR_TEAMS_LISTED_MAX,
  MCP_SCOPES,
  MENTION_TEXT_MAX_LENGTH,
  OAUTH_CLIENT_ID_MAX,
  OAUTH_INTENT_PAYLOAD_VERSION,
  OAUTH_CLIENT_SECRET_MAX,
  OAUTH_PROVIDERS,
  MCP_TOKEN_PREFIX,
  SAFE_ERROR_NAMES,
  SAFE_NODE_ERROR_CODES,
  UNKNOWN_ERROR_CODE,
  MCP_TOKEN_ENCODED_LENGTH,
  MCP_TOKEN_NAME_MAX,
  MCP_TOKEN_LIFETIMES,
  MCP_TOKEN_DEFAULT_DAYS,
  MAX_TCP_PORT,
  OUTBOUND_SCHEMES,
  WORKSPACE_PLAIN_KEYS,
  RETIRED_SETTINGS_KEYS,
  SECRET_SETTINGS_KEYS,
  PRICE_CONFIG_KEYS,
  ADMIN_CONFIG_KEYS,
  DEFAULT_SPEND_LIMIT_USD,
  BRIEF_LOOKBACK_DAYS_CEILING,
  BRIEF_MAX_MENTIONS_CEILING,
  DEFAULT_JEV_MODEL,
  LLM_MAX_OUTPUT_TOKENS_CEILING,
  LLM_MAX_OUTPUT_TOKENS_FLOOR,
  SUGGEST_MAX_POSTS_CEILING,
  SUGGEST_MAX_TERMS_CEILING,
  SUGGEST_POST_CHARS_CEILING,
  SUGGEST_POST_CHARS_FLOOR,
  INVITATION_ROLES,
  ACCOUNT_ADDRESS_MAX_LENGTH,
  ACCOUNT_EMAIL_MAX_LENGTH,
  ACCOUNT_TOKEN_LENGTH,
  SETUP_SECRET_VERSION_MAX,
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_HASH_VERSION,
  PASSWORD_HASH_ENCODED_MAX,
  PASSWORD_SCRYPT_MIN_N,
  PASSWORD_SCRYPT_MAX_N,
  PASSWORD_SCRYPT_MIN_R,
  PASSWORD_SCRYPT_MAX_R,
  PASSWORD_SCRYPT_MIN_P,
  PASSWORD_SCRYPT_MAX_P,
  PASSWORD_SCRYPT_MAX_WORK,
  BLUESKY_MAX_PAGE_SIZE,
  BRIEF_QUIET_DAY_MODES,
  CORE_LABELS,
  KEYWORD_GROUPS,
  GITHUB_MAX_PAGE_SIZE,
  GITHUB_MIN_BACKOFF_MS,
  HN_MAX_HITS_PER_PAGE,
  LLM_EFFORTS,
  LLM_PROVIDERS,
  LOG_FORMATS,
  LOG_LEVELS,
  MAX_POLL_INTERVAL_MINUTES,
  LIMITED_PLAN_IDS,
  PLAN_IDS,
  PLAN_LIMIT_CEILING,
  SPIKE_WEIGHT_MAX,
  BOUND_SECRET_VERSION,
  ENCRYPTED_SECRET_VERSION,
  ENCRYPTION_IV_BYTES,
  ENCRYPTION_KEY_BYTES,
  ENCRYPTION_TAG_BYTES,
  MAX_TIMER_MS,
  MAX_PORT,
  MINUTES_PER_DAY,
  MINUTES_PER_HOUR,
  X_HANDLE_PATTERN,
  MIN_POLL_INTERVAL_MINUTES,
  PRERELEASE_PART,
  REDDIT_MAX_PAGE_SIZE,
  SEMVER_PART,
  SENTIMENTS,
  SETTINGS_KEYS,
  X_MAX_PAGE_SIZE,
  X_MIN_PAGE_SIZE,
  X_PREVIEW_MEMORY_MAX_HOURS,
  X_RECENT_SEARCH_MINUTES,
  DEFAULT_OUTBOUND_PORTS,
  IPV4_MAPPED_PREFIX,
  NETWORK_EXCEPTION_LABEL_MAX,
  SMTP_TLS_MODES,
  WORKSPACE_NAME_MAX,
  DATABASE_URL_PROTOCOL,
  REDIS_URL_PROTOCOL,
  UNVERIFIED_POSTGRES_SSL_MODES,
} from './constants.ts';
import { canonicalHost } from './network/canonicalHost.ts';
import { classifyAddress } from './network/classifyAddress.ts';
import { exceptionRange } from './network/exceptionRange.ts';
import { timeZones } from './dates/timeZones.ts';

const spikeWeightSchema = z.coerce.number().min(0).max(SPIKE_WEIGHT_MAX);

export const mcpTokenValueSchema = z
  .string()
  .regex(
    new RegExp(
      `^${MCP_TOKEN_PREFIX}[A-Za-z0-9_-]{${String(MCP_TOKEN_ENCODED_LENGTH)}}$`,
    ),
  );
export const mcpTokenScopesSchema = z
  .array(z.enum(MCP_SCOPES))
  .min(1)
  .max(MCP_SCOPES.length)
  .refine((scopes) => new Set(scopes).size === scopes.length);
export const issueMcpTokenSchema = z
  .object({
    workspaceId: z.uuid(),
    name: z.string().trim().min(1).max(MCP_TOKEN_NAME_MAX),
    scopes: mcpTokenScopesSchema,
    lifetimeDays: z
      .union(MCP_TOKEN_LIFETIMES.map((days) => z.literal(days)))
      .default(MCP_TOKEN_DEFAULT_DAYS),
  })
  .strict();
export const revokeMcpTokenSchema = z
  .object({ workspaceId: z.uuid(), tokenId: z.uuid() })
  .strict();

export const rawMentionSchema = z.object({
  sourceType: z.string().min(1),
  externalId: z.string().min(1),
  url: z.url({ protocol: /^https?$/ }),
  author: z.string().nullable(),
  text: z.string().min(1).max(MENTION_TEXT_MAX_LENGTH),
  createdAt: z.date(),
});

export const httpsOriginSchema = z.url({ protocol: /^https$/ }).refine(
  (value) => {
    const url = new URL(value);
    return (
      url.username === '' &&
      url.password === '' &&
      url.pathname === '/' &&
      url.search === '' &&
      url.hash === ''
    );
  },
  { error: 'must be an HTTPS origin without credentials' },
);

export const optionalSourceCredential = z
  .string()
  .trim()
  .transform((value) => value || undefined)
  .optional();

export const optionalPrice = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.coerce.number().nonnegative().optional(),
);

export const codeSchema = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);

function commaList<T extends z.ZodType<unknown, string>>(item: T) {
  return z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean),
    )
    .pipe(z.array(item));
}

function base64Bytes(length: number) {
  return z
    .base64()
    .refine((value) => Buffer.from(value, 'base64').length === length, {
      error: `must be ${String(length)} bytes, base64`,
    });
}

export const briefTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const briefTimeZoneSchema = z
  .string()
  .refine((zone) => timeZones().includes(zone), {
    error: 'must be an IANA time zone such as Africa/Lagos',
  });

export const briefScheduleSchema = z.object({
  time: briefTimeSchema,
  timezone: briefTimeZoneSchema,
  quietDay: z.enum(BRIEF_QUIET_DAY_MODES),
});

export const configSchema = z.object({
  DATABASE_URL: z
    .url({
      protocol: DATABASE_URL_PROTOCOL,
      error: 'is not a valid URL',
      abort: true,
    })
    .refine(
      (value) => {
        const { searchParams } = new URL(value);
        const modes = [
          ...searchParams.getAll('sslmode'),
          ...searchParams.getAll('ssl'),
        ];
        return (
          modes.length <= 1 &&
          modes.every((mode) => !UNVERIFIED_POSTGRES_SSL_MODES.includes(mode))
        );
      },
      {
        error:
          'needs one TLS setting that checks certificates. Use sslmode=verify-full',
      },
    ),
  REDIS_URL: z
    .url({
      protocol: REDIS_URL_PROTOCOL,
      error: 'is not a valid URL',
      abort: true,
    })
    .refine((value) => !new URL(value).searchParams.has('tls'), {
      error: 'sets tls in the URL. Use rediss:// for TLS instead',
    }),
  QUEUE_PREFIX: z
    .string()
    .regex(/^[\w-]+$/, { error: 'use letters, digits, - and _ only' })
    .default('bull'),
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
  POLL_INTERVAL_MINUTES: z.coerce
    .number()
    .int()
    .min(MIN_POLL_INTERVAL_MINUTES)
    .max(MAX_POLL_INTERVAL_MINUTES)
    .default(30),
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
  X_PREVIEW_MEMORY_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(X_PREVIEW_MEMORY_MAX_HOURS)
    .default(24),
  X_QUERY_LANGUAGES: commaList(z.string().regex(/^[a-z]{2,3}$/)),
  LLM_PROVIDER: z.enum(LLM_PROVIDERS).default('ollama'),
  LLM_MODEL: optionalSourceCredential,
  OPENAI_API_KEY: optionalSourceCredential,
  ANTHROPIC_API_KEY: optionalSourceCredential,
  OLLAMA_BASE_URL: z
    .url({ protocol: /^https?$/ })
    .refine((value) => {
      const url = new URL(value);
      return url.username === '' && url.password === '';
    }, 'must not contain a username or password')
    .default('http://localhost:11434/v1'),
  LLM_PRICE_INPUT_PER_MTOK: optionalPrice,
  LLM_PRICE_OUTPUT_PER_MTOK: optionalPrice,
  LLM_EFFORT: z.enum(LLM_EFFORTS).default('low'),
  LLM_MAX_OUTPUT_TOKENS: z.coerce
    .number()
    .int()
    .min(LLM_MAX_OUTPUT_TOKENS_FLOOR)
    .max(LLM_MAX_OUTPUT_TOKENS_CEILING)
    .default(8000),
  LLM_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(120_000),
  CLASSIFY_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(2),
  TYPESAFE_API_KEY: optionalSourceCredential,
  JEV_MODEL: z.string().trim().min(1).default(DEFAULT_JEV_MODEL),
  JEV_PRICE_PER_MTOK: z.coerce.number().nonnegative().default(0.042),
  JEV_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(10_000),
  JEV_MIN_LABEL_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.6),
  JEV_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(5),
  SUMMARY_MIN_RELEVANCE: z.coerce.number().int().min(0).max(100).default(50),
  ENCRYPTION_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    base64Bytes(ENCRYPTION_KEY_BYTES).optional(),
  ),
  SPIKE_CHECK_MINUTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(MINUTES_PER_DAY)
    .default(5),
  SPIKE_WINDOW_MINUTES: z.coerce.number().int().positive().default(60),
  SPIKE_MIN_MENTIONS: z.coerce.number().int().positive().default(30),
  SPIKE_MIN_AUTHORS: z.coerce.number().int().positive().default(10),
  SPIKE_BASELINE_MULTIPLIER: z.coerce.number().positive().default(3),
  SPIKE_BASELINE_DAYS: z.coerce.number().int().positive().default(7),
  SPIKE_CEO_TAG_WEIGHT: z.coerce.number().min(1).default(3),
  SPIKE_SURGE_HOURS: z.coerce.number().positive().default(3),
  SPIKE_MIN_RELEVANCE: z.coerce.number().int().min(0).max(100).default(50),
  SPIKE_WEIGHT_BUG: spikeWeightSchema.default(1),
  SPIKE_WEIGHT_COMPLAINT: spikeWeightSchema.default(1),
  SPIKE_WEIGHT_QUESTION: spikeWeightSchema.default(0.5),
  SPIKE_WEIGHT_FEATURE_REQUEST: spikeWeightSchema.default(0.5),
  SPIKE_WEIGHT_COMPETITOR_MENTION: spikeWeightSchema.default(0.5),
  SPIKE_WEIGHT_LEAD: spikeWeightSchema.default(0),
  SPIKE_WEIGHT_PRAISE: spikeWeightSchema.default(0),
  SPIKE_WEIGHT_OTHER: spikeWeightSchema.default(0),
  BRIEF_TIME: briefTimeSchema.default('08:00'),
  BRIEF_TIMEZONE: briefTimeZoneSchema.default('UTC'),
  BRIEF_TICK_MINUTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(MINUTES_PER_HOUR)
    .default(15),
  BRIEF_QUIET_DAY: z.enum(BRIEF_QUIET_DAY_MODES).default('send'),
  BRIEF_MIN_RELEVANCE: z.coerce.number().int().min(0).max(100).default(50),
  BRIEF_MAX_MENTIONS: z.coerce
    .number()
    .int()
    .min(1)
    .max(BRIEF_MAX_MENTIONS_CEILING)
    .default(20),
  BRIEF_LOOKBACK_DAYS: z.coerce
    .number()
    .int()
    .min(1)
    .max(BRIEF_LOOKBACK_DAYS_CEILING)
    .default(7),
  SUGGEST_MAX_POSTS: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUGGEST_MAX_POSTS_CEILING)
    .default(50),
  SUGGEST_POST_CHARS: z.coerce
    .number()
    .int()
    .min(SUGGEST_POST_CHARS_FLOOR)
    .max(SUGGEST_POST_CHARS_CEILING)
    .default(500),
  SUGGEST_MAX_TERMS: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUGGEST_MAX_TERMS_CEILING)
    .default(10),
  SMTP_HOST: optionalSourceCredential,
  SMTP_PORT: z.coerce.number().int().min(1).max(MAX_PORT).default(587),
  SMTP_USER: optionalSourceCredential,
  SMTP_PASSWORD: optionalSourceCredential,
  BRIEF_FROM: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.email().optional(),
  ),
  BRIEF_TO: commaList(z.email()),
  APP_URL: z.url({ protocol: /^https?$/ }).default('http://localhost:3000'),
  TRUSTED_PROXY: z.stringbool().default(false),
  MCP_HOST: z.string().min(1).default('127.0.0.1'),
  MCP_ALLOWED_ORIGINS: commaList(
    z.url().transform((url) => new URL(url).origin),
  ),
  MCP_PORT: z.coerce.number().int().min(1).max(MAX_PORT).default(3333),
  MCP_PUBLIC_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url({ protocol: /^https?$/ }).optional(),
  ),
  OUTPUT_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(10_000),
  OUTPUT_JOB_BUDGET_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TIMER_MS)
    .default(60_000),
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
  REGION_PACKS: commaList(codeSchema),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  LOG_FORMAT: z.enum(LOG_FORMATS).default('json'),
  WORKER_POLL_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(4),
  WORKER_WORKSPACE_CONCURRENCY: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .default(2),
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

const adminLimitFields = {
  X_MONTHLY_CAP_MAX_USD: z.number().nonnegative(),
  LLM_MONTHLY_BUDGET_MAX_USD: z.number().nonnegative(),
  POLL_INTERVAL_FLOOR_MINUTES: z
    .number()
    .int()
    .min(MIN_POLL_INTERVAL_MINUTES)
    .max(MAX_POLL_INTERVAL_MINUTES),
  BRIEF_MAX_MENTIONS_LIMIT: z
    .number()
    .int()
    .min(1)
    .max(BRIEF_MAX_MENTIONS_CEILING),
  BRIEF_LOOKBACK_DAYS_LIMIT: z
    .number()
    .int()
    .min(1)
    .max(BRIEF_LOOKBACK_DAYS_CEILING),
  SUGGEST_MAX_POSTS_LIMIT: z
    .number()
    .int()
    .min(1)
    .max(SUGGEST_MAX_POSTS_CEILING),
  SUGGEST_POST_CHARS_LIMIT: z
    .number()
    .int()
    .min(SUGGEST_POST_CHARS_FLOOR)
    .max(SUGGEST_POST_CHARS_CEILING),
  SUGGEST_MAX_TERMS_LIMIT: z
    .number()
    .int()
    .min(1)
    .max(SUGGEST_MAX_TERMS_CEILING),
  X_PREVIEW_MAX_RESULTS_LIMIT: z
    .number()
    .int()
    .min(X_MIN_PAGE_SIZE)
    .max(X_MAX_PAGE_SIZE),
  X_PREVIEW_SAMPLE_MINUTES_LIMIT: z
    .number()
    .int()
    .min(1)
    .max(X_RECENT_SEARCH_MINUTES),
  LLM_MAX_OUTPUT_TOKENS_LIMIT: z
    .number()
    .int()
    .min(LLM_MAX_OUTPUT_TOKENS_FLOOR)
    .max(LLM_MAX_OUTPUT_TOKENS_CEILING),
  JEV_MODELS: z.array(z.string().trim().min(1)).min(1),
};

export const adminLimitChoicesSchema = z
  .object(adminLimitFields)
  .partial()
  .strict();

export const adminLimitsSchema = z
  .object({
    X_MONTHLY_CAP_MAX_USD: adminLimitFields.X_MONTHLY_CAP_MAX_USD.default(
      DEFAULT_SPEND_LIMIT_USD,
    ),
    LLM_MONTHLY_BUDGET_MAX_USD:
      adminLimitFields.LLM_MONTHLY_BUDGET_MAX_USD.default(
        DEFAULT_SPEND_LIMIT_USD,
      ),
    POLL_INTERVAL_FLOOR_MINUTES:
      adminLimitFields.POLL_INTERVAL_FLOOR_MINUTES.default(
        MIN_POLL_INTERVAL_MINUTES,
      ),
    BRIEF_MAX_MENTIONS_LIMIT: adminLimitFields.BRIEF_MAX_MENTIONS_LIMIT.default(
      BRIEF_MAX_MENTIONS_CEILING,
    ),
    BRIEF_LOOKBACK_DAYS_LIMIT:
      adminLimitFields.BRIEF_LOOKBACK_DAYS_LIMIT.default(
        BRIEF_LOOKBACK_DAYS_CEILING,
      ),
    SUGGEST_MAX_POSTS_LIMIT: adminLimitFields.SUGGEST_MAX_POSTS_LIMIT.default(
      SUGGEST_MAX_POSTS_CEILING,
    ),
    SUGGEST_POST_CHARS_LIMIT: adminLimitFields.SUGGEST_POST_CHARS_LIMIT.default(
      SUGGEST_POST_CHARS_CEILING,
    ),
    SUGGEST_MAX_TERMS_LIMIT: adminLimitFields.SUGGEST_MAX_TERMS_LIMIT.default(
      SUGGEST_MAX_TERMS_CEILING,
    ),
    X_PREVIEW_MAX_RESULTS_LIMIT:
      adminLimitFields.X_PREVIEW_MAX_RESULTS_LIMIT.default(X_MAX_PAGE_SIZE),
    X_PREVIEW_SAMPLE_MINUTES_LIMIT:
      adminLimitFields.X_PREVIEW_SAMPLE_MINUTES_LIMIT.default(
        X_RECENT_SEARCH_MINUTES,
      ),
    LLM_MAX_OUTPUT_TOKENS_LIMIT:
      adminLimitFields.LLM_MAX_OUTPUT_TOKENS_LIMIT.default(
        LLM_MAX_OUTPUT_TOKENS_CEILING,
      ),
    JEV_MODELS: adminLimitFields.JEV_MODELS.default([DEFAULT_JEV_MODEL]),
  })
  .strict();

export const adminValuesSchema = z.partialRecord(
  z.enum([...ADMIN_CONFIG_KEYS, ...PRICE_CONFIG_KEYS]),
  z.string(),
);

export const systemEmailSchema = z
  .object({
    host: z.string().trim().min(1),
    port: z.number().int().min(1).max(MAX_TCP_PORT),
    user: z.string().trim().min(1).optional(),
    from: z.email(),
  })
  .strict();

export const systemEmailSecretsSchema = z.object({
  emailPassword: z.string().min(1),
});

const planCount = z.number().int().min(1).max(PLAN_LIMIT_CEILING);
export const planLimitsSchema = z
  .object({
    maxProjects: planCount,
    maxKeywords: planCount,
    pollFloorMinutes: z
      .number()
      .int()
      .min(MIN_POLL_INTERVAL_MINUTES)
      .max(MAX_POLL_INTERVAL_MINUTES),
    retentionDays: planCount,
    idlePauseDays: planCount,
  })
  .strict();
export const signupSettingsSchema = z
  .object({
    open: z.boolean(),
    plan: z.enum(LIMITED_PLAN_IDS),
    maxWorkspaces: z.number().int().min(0).max(PLAN_LIMIT_CEILING),
  })
  .partial()
  .strict();
export const adminPlansSchema = z
  .object({ free: planLimitsSchema.partial() })
  .partial()
  .strict();

export const adminSettingsSchema = z
  .object({
    values: adminValuesSchema.default({}),
    limits: adminLimitChoicesSchema.default({}),
    email: systemEmailSchema.optional(),
    plans: adminPlansSchema.default({}),
    signup: signupSettingsSchema.default({}),
  })
  .strict();

const retiredSettingsKeySchema = z.enum(RETIRED_SETTINGS_KEYS);

const withoutRetiredKeys = z
  .record(z.string(), z.unknown())
  .transform((values) =>
    Object.fromEntries(
      Object.entries(values).filter(
        ([name]) => !retiredSettingsKeySchema.safeParse(name).success,
      ),
    ),
  );

export const workspaceOptionsSchema = withoutRetiredKeys.pipe(
  z.partialRecord(
    z.enum([...WORKSPACE_PLAIN_KEYS, ...PRICE_CONFIG_KEYS]),
    z.string(),
  ),
);

export const workspaceSecretsSchema = z.partialRecord(
  z.enum(SECRET_SETTINGS_KEYS),
  z.string(),
);

export const textSchema = z.string().trim().min(1);
export const labelIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/);
export const routeMatchSchema = z.strictObject({
  label: labelIdSchema.optional(),
  minRelevance: z.coerce.number().int().min(0).max(100).optional(),
  source: z.string().min(1).optional(),
});
export const languageSchema = z.string().regex(/^[a-z]{2,3}$/);
export const semverSchema = z
  .string()
  .regex(
    new RegExp(
      `^${SEMVER_PART}\\.${SEMVER_PART}\\.${SEMVER_PART}(?:-${PRERELEASE_PART}(?:\\.${PRERELEASE_PART})*)?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$`,
    ),
    'Expected a semantic version',
  );
export const xHandleSchema = z
  .string()
  .regex(new RegExp(`^${X_HANDLE_PATTERN}$`));
export const watchlistsSchema = z.record(
  labelIdSchema,
  z.array(
    z.strictObject({
      brand: textSchema,
      handle: xHandleSchema,
      source: z.url({ protocol: /^https$/ }).optional(),
    }),
  ),
);
export const regionPackFields = {
  id: codeSchema,
  name: textSchema,
  description: textSchema,
  version: semverSchema,
  maintainers: z
    .array(
      z
        .string()
        .max(39)
        .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/)
        .refine((value) => !value.includes('--'), 'Invalid GitHub username'),
    )
    .min(1),
  languages: z.array(languageSchema).min(1),
  x_query: z.strictObject({
    lang_filter: z.union([z.literal('none'), z.array(languageSchema).min(1)]),
  }),
  labels: z.array(
    z.strictObject({
      id: labelIdSchema,
      parent: z.enum(CORE_LABELS),
      description: textSchema,
    }),
  ),
  classifier_examples: z.array(
    z.strictObject({
      text: textSchema,
      label: labelIdSchema,
      sentiment: z.enum(SENTIMENTS),
    }),
  ),
  complaint_phrases: z.array(textSchema),
  nicknames: z.array(
    z.strictObject({ brand: textSchema, nickname: textSchema }),
  ),
  watchlists: watchlistsSchema,
  spike_alerts: z.strictObject({
    window_minutes: z.int().positive(),
    min_mentions: z.int().positive(),
    baseline_multiplier: z.number().positive(),
    baseline_days: z.int().positive(),
    ceo_tag_weight: z.number().min(1),
    surge_hours: z.number().positive(),
  }),
};
export const regionPackSchema = z
  .strictObject(regionPackFields)
  .superRefine((pack, ctx) => {
    const ids = new Set<string>(CORE_LABELS);
    pack.labels.forEach((label, index) => {
      if (ids.has(label.id))
        ctx.addIssue({
          code: 'custom',
          path: ['labels', index, 'id'],
          message: 'Label must be unique and cannot shadow a core label',
        });
      ids.add(label.id);
    });
    pack.classifier_examples.forEach((example, index) => {
      if (!ids.has(example.label))
        ctx.addIssue({
          code: 'custom',
          path: ['classifier_examples', index, 'label'],
          message:
            'Example label must be a core label or declared in this pack',
        });
    });
  });
export const packFileSchema = z.strictObject({
  ...regionPackFields,
  watchlists: z.union([
    watchlistsSchema,
    z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.ya?ml$/),
  ]),
});

export const handleLookupResponseSchema = z
  .object({
    data: z
      .array(
        z.object({
          id: z.string().regex(/^\d{1,19}$/),
          username: xHandleSchema,
        }),
      )
      .optional(),
    errors: z.array(z.unknown()).optional(),
  })
  .refine(
    (value) => value.data !== undefined || (value.errors?.length ?? 0) > 0,
    'Expected user data or lookup errors',
  )
  .transform((value) => ({ ...value, data: value.data ?? [] }));

export const encryptedSecretSchema = z.tuple([
  z.literal(ENCRYPTED_SECRET_VERSION),
  base64Bytes(ENCRYPTION_IV_BYTES),
  base64Bytes(ENCRYPTION_TAG_BYTES),
  z.base64(),
]);

export const boundSecretSchema = z.tuple([
  z.literal(BOUND_SECRET_VERSION),
  base64Bytes(ENCRYPTION_IV_BYTES),
  base64Bytes(ENCRYPTION_TAG_BYTES),
  z.base64(),
]);

export const settingsValuesSchema = withoutRetiredKeys.pipe(
  z.partialRecord(z.enum(SETTINGS_KEYS), z.string()),
);

const scryptParameter = z
  .string()
  .regex(/^[1-9][0-9]*$/)
  .transform(Number)
  .pipe(z.number().int());
export const accountHashSchema = z
  .string()
  .max(PASSWORD_HASH_ENCODED_MAX)
  .transform((value) => value.split('$'))
  .pipe(
    z.tuple([
      z.literal('scrypt'),
      z.literal(PASSWORD_HASH_VERSION),
      scryptParameter
        .pipe(z.number().min(PASSWORD_SCRYPT_MIN_N).max(PASSWORD_SCRYPT_MAX_N))
        .refine((value) => Number.isInteger(Math.log2(value))),
      scryptParameter.pipe(
        z.number().min(PASSWORD_SCRYPT_MIN_R).max(PASSWORD_SCRYPT_MAX_R),
      ),
      scryptParameter.pipe(
        z.number().min(PASSWORD_SCRYPT_MIN_P).max(PASSWORD_SCRYPT_MAX_P),
      ),
      z.string().regex(/^[A-Za-z0-9_-]{22}$/),
      z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    ]),
  )
  .refine((parts) => parts[2] * parts[3] * parts[4] <= PASSWORD_SCRYPT_MAX_WORK)
  .transform((parts) => ({
    N: parts[2],
    r: parts[3],
    p: parts[4],
    salt: parts[5],
    hash: parts[6],
  }));

export const accountEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(ACCOUNT_EMAIL_MAX_LENGTH)
  .pipe(z.email());
export const createWorkspaceSchema = z
  .object({ name: z.string().trim().min(1).max(WORKSPACE_NAME_MAX) })
  .strict();
export const workspacePlanSchema = z
  .object({ workspaceId: z.uuid(), plan: z.enum(PLAN_IDS) })
  .strict();
export const reissueOwnerLinkSchema = z
  .object({ workspaceId: z.uuid(), ownerEmail: accountEmailSchema })
  .strict();
export const superAdminMcpTokenSchema = issueMcpTokenSchema
  .extend({
    email: accountEmailSchema,
    passwordFile: z.string().min(1),
    outputFile: z.string().min(1),
  })
  .strict();
export const accountPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH)
  .max(PASSWORD_MAX_LENGTH);
export const opaqueTokenSchema = z
  .string()
  .length(ACCOUNT_TOKEN_LENGTH)
  .regex(/^[A-Za-z0-9_-]+$/);
export const setupEnvSchema = z.object({
  SETUP_SECRET: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().optional(),
  ),
  SETUP_SECRET_VERSION: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().optional(),
  ),
});
export const recoveryEnvSchema = z.object({
  RECOVERY_VERSION: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().optional(),
  ),
});
export const setupSecretVersionSchema = z
  .string()
  .regex(/^[1-9][0-9]*$/)
  .transform(Number)
  .pipe(z.number().int().max(SETUP_SECRET_VERSION_MAX));
export const bootstrapAccountSchema = z.object({
  token: z.string().trim().pipe(opaqueTokenSchema),
  email: accountEmailSchema,
  password: accountPasswordSchema,
  address: z
    .string()
    .max(ACCOUNT_ADDRESS_MAX_LENGTH)
    .nullable()
    .optional()
    .default(null),
});
export const accountLoginSchema = z.object({
  email: accountEmailSchema,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  address: z.string().max(ACCOUNT_ADDRESS_MAX_LENGTH).nullable(),
});
const accountAddressSchema = z
  .string()
  .max(ACCOUNT_ADDRESS_MAX_LENGTH)
  .nullable()
  .optional()
  .default(null);
export const signupAccountSchema = z.object({
  email: accountEmailSchema,
  accepted: z.literal(true),
  address: accountAddressSchema,
});
export const verifyEmailSchema = z.object({
  token: z.string().trim().pipe(opaqueTokenSchema),
  password: accountPasswordSchema,
  address: accountAddressSchema,
});
export const issueAccountTokenSchema = z.discriminatedUnion('purpose', [
  z.object({ purpose: z.literal('bootstrap') }),
  z.object({ purpose: z.literal('password-reset'), email: accountEmailSchema }),
]);

export const recoverAccountSchema = z.object({
  token: z.string().trim().pipe(opaqueTokenSchema),
  email: accountEmailSchema,
  password: accountPasswordSchema,
  address: z
    .string()
    .max(ACCOUNT_ADDRESS_MAX_LENGTH)
    .nullable()
    .optional()
    .default(null),
});

export const resetAccountSchema = z.object({
  token: opaqueTokenSchema,
  password: accountPasswordSchema,
  address: z
    .string()
    .max(ACCOUNT_ADDRESS_MAX_LENGTH)
    .nullable()
    .optional()
    .default(null),
});

export const accountChangeSchema = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  password: accountPasswordSchema,
});

export const accountEmailRequestSchema = z.object({
  email: accountEmailSchema,
  address: z
    .string()
    .max(ACCOUNT_ADDRESS_MAX_LENGTH)
    .nullable()
    .optional()
    .default(null),
});

export const accountsIssueArgsSchema = z.union([
  z.tuple([z.literal('bootstrap')]),
  z.tuple([z.literal('password-reset'), accountEmailSchema]),
]);
export const accountsUnlockArgsSchema = z.union([
  z.tuple([accountEmailSchema]),
  z.tuple([
    accountEmailSchema,
    z.string().min(1).max(ACCOUNT_ADDRESS_MAX_LENGTH),
  ]),
]);

export const memberRoleSchema = z.enum(INVITATION_ROLES);
export const memberChangeSchema = z.intersection(
  z.object({
    workspaceId: z.uuid(),
    password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
    address: z
      .string()
      .max(ACCOUNT_ADDRESS_MAX_LENGTH)
      .nullable()
      .optional()
      .default(null),
  }),
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('invite'),
      email: accountEmailSchema,
      role: memberRoleSchema,
    }),
    z.object({ kind: z.literal('revoke'), invitationId: z.uuid() }),
    z.object({
      kind: z.literal('role'),
      userId: z.uuid(),
      role: memberRoleSchema,
    }),
    z.object({ kind: z.literal('remove'), userId: z.uuid() }),
    z.object({ kind: z.literal('transfer'), userId: z.uuid() }),
    z.object({ kind: z.literal('leave') }),
  ]),
);
export const acceptInvitationSchema = z.object({
  token: opaqueTokenSchema,
  session: opaqueTokenSchema.nullable(),
  address: z
    .string()
    .max(ACCOUNT_ADDRESS_MAX_LENGTH)
    .nullable()
    .optional()
    .default(null),
});

const outboundScopeSchema = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('workspace'), workspaceId: z.string().min(1) })
    .strict(),
  z.object({ kind: z.literal('admin') }).strict(),
]);

export const policySnapshotSchema = z
  .object({
    generation: z.number().int().nonnegative(),
    exceptions: z.array(
      z
        .object({
          scope: outboundScopeSchema,
          scheme: z.enum(OUTBOUND_SCHEMES),
          host: z.string().min(1),
          port: z.number().int().min(1).max(MAX_TCP_PORT),
          address: z.union([z.ipv4(), z.ipv6()]),
          cidr: z.string().min(1).optional(),
          smtpTls: z.enum(SMTP_TLS_MODES).optional(),
        })
        .strict()
        .refine(
          ({ scheme, port, smtpTls }) =>
            scheme === 'smtp' &&
            !DEFAULT_OUTBOUND_PORTS.smtp.some((known) => known === port)
              ? smtpTls !== undefined
              : smtpTls === undefined,
          {
            path: ['smtpTls'],
            error: 'is required for, and only for, a non-default SMTP port',
          },
        )
        .refine(
          ({ cidr, address }) =>
            cidr === undefined || exceptionRange(cidr, address),
          {
            path: ['cidr'],
            error: 'must be a private range containing address',
          },
        ),
    ),
  })
  .strict();

const ipAddressSchema = z.union([z.ipv4(), z.ipv6()]);

const canonicalHostSchema = z
  .string()
  .min(1)
  .transform((raw, context) => {
    const host = canonicalHost(raw);
    if (host === null) {
      context.addIssue({
        code: 'custom',
        error: 'must be a host name or IP address only',
      });
      return z.NEVER;
    }
    return host;
  });

const networkExceptionScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('workspace'), workspaceId: z.uuid() }).strict(),
  z.object({ kind: z.literal('admin') }).strict(),
]);

export const networkExceptionApprovalSchema = z
  .object({
    scope: networkExceptionScopeSchema,
    revision: z.number().int().nonnegative(),
    scheme: z.enum(OUTBOUND_SCHEMES),
    host: canonicalHostSchema,
    port: z.number().int().min(1).max(MAX_TCP_PORT),
    address: canonicalHostSchema.pipe(ipAddressSchema),
    cidr: z.string().min(1).optional(),
    smtpTls: z.enum(SMTP_TLS_MODES).optional(),
    label: z.string().trim().min(1).max(NETWORK_EXCEPTION_LABEL_MAX),
  })
  .strict()
  .superRefine((value, context) => {
    const fail = (path: string, error: string) => {
      context.addIssue({ code: 'custom', path: [path], error });
    };
    if (
      ipAddressSchema.safeParse(value.host).success &&
      value.host !== value.address
    )
      fail('address', 'must be the same IP as the host');
    if (value.address.startsWith(IPV4_MAPPED_PREFIX))
      fail('address', 'must be the IPv4 address itself');
    const kind = classifyAddress(value.address);
    const standard: readonly number[] = DEFAULT_OUTBOUND_PORTS[value.scheme];
    if (kind === 'refused') fail('address', 'is never allowed');
    if (kind === 'public' && standard.includes(value.port))
      fail('port', 'is already allowed for public addresses');
    if (kind === 'public' && value.cidr !== undefined)
      fail('cidr', 'is only allowed for private addresses');
    if (value.cidr !== undefined && !exceptionRange(value.cidr, value.address))
      fail('cidr', 'must be a private range containing address');
    if (
      (value.scheme === 'smtp' && !standard.includes(value.port)) !==
      (value.smtpTls !== undefined)
    )
      fail('smtpTls', 'is required for, and only for, a non-default SMTP port');
  });

export const networkExceptionRemovalSchema = z
  .object({
    scope: networkExceptionScopeSchema,
    revision: z.number().int().nonnegative(),
    id: z.uuid(),
  })
  .strict();
export const settingsResetArgsSchema = z
  .object({
    workspace: z.uuid(),
    'dry-run': z.boolean(),
    yes: z.boolean(),
    'infra-env': z.string().min(1),
  })
  .strict()
  .refine((args) => args['dry-run'] !== args.yes);
export const errorCodeSchema = z.object({ code: z.string() });

export const safeErrorDiagnosticSchema = z.object({
  name: z.enum(SAFE_ERROR_NAMES).catch('Error'),
  code: z
    .union([
      z.enum(SAFE_NODE_ERROR_CODES),
      z.string().regex(/^(?:[0-9]{2}|XX|P0|F0|HV)[0-9A-Z]{3}$/),
    ])
    .catch(UNKNOWN_ERROR_CODE),
});

export const safeErrorCauseSchema = z.object({
  cause: safeErrorDiagnosticSchema,
});

const oauthClientIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(OAUTH_CLIENT_ID_MAX)
  .regex(/^[\x21-\x7e]+$/);
const oauthClientSecretSchema = z
  .string()
  .trim()
  .min(1)
  .max(OAUTH_CLIENT_SECRET_MAX)
  .regex(/^[\x21-\x7e]+$/);

export const oauthApplicationSecretsSchema = z
  .object({
    clientId: oauthClientIdSchema,
    clientSecret: oauthClientSecretSchema,
  })
  .strict();

export const oauthApplicationChangeSchema = z
  .object({
    provider: z.enum(OAUTH_PROVIDERS),
    applicationId: z.uuid().nullable(),
    revision: z.int().min(1).nullable(),
    clientId: oauthClientIdSchema.nullable(),
    clientSecret: oauthClientSecretSchema.nullable(),
    enabled: z.boolean(),
  })
  .strict();

const stagedText = z
  .string()
  .min(1)
  .max(OAUTH_CLIENT_SECRET_MAX * 8);
const stagedName = z.string().max(OAUTH_CLIENT_ID_MAX);
const linearToken = stagedText.regex(/^[\x21-\x7e]+$/);
const linearScopes = z.array(stagedName).max(50);
const linearIdentity = z.string().min(1).max(OAUTH_CLIENT_ID_MAX);
const linearTeam = z
  .object({ id: linearIdentity, name: linearIdentity })
  .strict();

export const linearTeamDiscoverySchema = z
  .object({
    organizationId: linearIdentity,
    organizationName: linearIdentity,
    teams: z.array(linearTeam).max(LINEAR_TEAMS_LISTED_MAX),
    next: z
      .string()
      .min(1)
      .max(OAUTH_CLIENT_SECRET_MAX * 8)
      .nullable(),
    loadedAt: z.iso.datetime(),
  })
  .strict();

export const linearCredentialsSchema = z
  .object({
    version: z.literal(LINEAR_PAYLOAD_VERSION),
    accessToken: linearToken,
    refreshToken: linearToken,
    scopes: linearScopes,
  })
  .strict();

export const linearPreviousCredentialsSchema = linearCredentialsSchema
  .extend({ accessExpiresAt: z.iso.datetime() })
  .strict();

export const linearRouteOutputSchema = z.union([
  z
    .object({
      kind: z.literal('linear'),
      apiKey: z.string().min(1),
      teamId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      kind: z.literal('linear'),
      teamId: z.string().min(1),
      connectionId: z.uuid(),
    })
    .strict(),
]);

export const stagedConnectionSchema = z.discriminatedUnion('provider', [
  z
    .object({
      provider: z.literal('slack'),
      webhookUrl: stagedText,
      channelId: stagedName,
      channelName: stagedName,
      teamId: stagedName,
      teamName: stagedName,
      configurationUrl: stagedText.nullable(),
    })
    .strict(),
  z
    .object({
      provider: z.literal('discord'),
      webhookUrl: stagedText,
      webhookId: stagedName,
      webhookToken: stagedText,
      channelId: stagedName,
      guildId: stagedName,
      name: stagedName,
    })
    .strict(),
  z
    .object({
      provider: z.literal('linear'),
      accessToken: linearToken,
      refreshToken: linearToken,
      accessExpiresAt: z.iso.datetime(),
      scopes: linearScopes,
      teams: linearTeamDiscoverySchema.nullable(),
    })
    .strict(),
]);

export const oauthIntentPayloadSchema = z
  .object({
    version: z.literal(OAUTH_INTENT_PAYLOAD_VERSION),
    verifier: z.string().min(1).max(OAUTH_CLIENT_ID_MAX).nullable(),
    staged: stagedConnectionSchema.nullable(),
  })
  .strict();

export const connectionDetailsSchema = z.discriminatedUnion('provider', [
  z
    .object({
      provider: z.literal('slack'),
      teamId: stagedName,
      teamName: stagedName,
      channelId: stagedName,
      channelName: stagedName,
      configurationUrl: stagedText.nullable(),
    })
    .strict(),
  z
    .object({
      provider: z.literal('discord'),
      guildId: stagedName,
      channelId: stagedName,
      webhookId: stagedName,
      name: stagedName,
    })
    .strict(),
  z
    .object({
      version: z.literal(LINEAR_PAYLOAD_VERSION),
      provider: z.literal('linear'),
      organizationId: linearIdentity,
      organizationName: linearIdentity,
      teamId: linearIdentity,
      teamName: linearIdentity,
    })
    .strict(),
]);

export const cleanupPayloadSchema = z.discriminatedUnion('operation', [
  z
    .object({
      operation: z.literal('slack-manual'),
      configurationUrl: stagedText,
    })
    .strict(),
  z
    .object({
      operation: z.literal('discord-webhook-delete'),
      webhookId: z.string().regex(/^[0-9]{1,20}$/),
      webhookToken: z
        .string()
        .min(1)
        .max(OAUTH_CLIENT_ID_MAX)
        .regex(/^[A-Za-z0-9_-]+$/),
    })
    .strict(),
]);

export const webhookOutputSchema = z.object({
  kind: z.enum(['slack', 'discord']),
  webhookUrl: z.string(),
});

const linearIssueEvidence = z
  .object({
    id: z.string().min(1).max(OAUTH_CLIENT_ID_MAX),
    url: z
      .url({ protocol: /^https$/, hostname: /^linear\.app$/ })
      .max(OAUTH_CLIENT_SECRET_MAX * 8)
      .refine((value) => {
        const url = new URL(value);
        return url.username === '' && url.password === '' && url.port === '';
      }),
  })
  .strict();
const receipt = <T extends z.ZodRawShape>(shape: T) =>
  z.object({ version: z.literal(LINEAR_PAYLOAD_VERSION), ...shape }).strict();

export const linearReceiptSchema = z.union([
  receipt({
    operation: z.literal('attachment-lookup'),
    outcome: z.literal('ok'),
    linked: linearIssueEvidence.nullable(),
  }),
  receipt({
    operation: z.literal('issue-lookup'),
    outcome: z.literal('ok'),
    issue: linearIssueEvidence.nullable(),
  }),
  receipt({
    operation: z.literal('issue-create'),
    outcome: z.literal('ok'),
    issue: linearIssueEvidence,
  }),
  receipt({
    operation: z.literal('attachment-create'),
    outcome: z.literal('ok'),
  }),
  receipt({
    operation: z.literal('team-test'),
    outcome: z.literal('ok'),
    found: z.boolean(),
  }),
  receipt({
    operation: z.enum(LINEAR_REQUEST_OPERATIONS),
    outcome: z.literal('unsent'),
  }),
  receipt({
    operation: z.enum(LINEAR_READ_OPERATIONS),
    outcome: z.literal('read-failed'),
    status: z.int().min(100).max(599).nullable(),
  }),
  receipt({
    operation: z.enum(LINEAR_MUTATION_OPERATIONS),
    outcome: z.literal('rejected'),
    status: z.int().min(400).max(499),
  }),
  receipt({
    operation: z.enum(LINEAR_MUTATION_OPERATIONS),
    outcome: z.literal('unknown'),
  }),
]);

export const seedArgsSchema = z
  .object({ workspace: z.uuid(), 'infra-env': z.string().min(1) })
  .strict();

export const sampleDataSchema = z.object({
  project: z.object({
    name: z.string(),
    website: z.string(),
    description: z.string(),
    xHandle: z.string(),
    packs: z.array(z.string()),
    keywords: z.array(z.string()),
    negativeKeywords: z.array(z.string()),
  }),
  sources: z.array(z.string()),
  mentions: z.array(
    z.object({
      source: z.string(),
      author: z.string(),
      minutesAgo: z.number().int().nonnegative(),
      text: z.string(),
      matched: z.array(z.string()),
      label: z.string().nullable(),
      parent: z.enum(CORE_LABELS).nullable(),
      sentiment: z.enum(SENTIMENTS).nullable(),
      relevance: z.number().int().nullable(),
      summary: z.string().nullable(),
      handled: z.boolean().optional(),
      copies: z
        .array(z.object({ source: z.string(), author: z.string() }))
        .optional(),
    }),
  ),
  budgets: z.array(
    z.object({
      provider: z.enum(['x', 'llm']),
      capUsd: z.number(),
      spentUsd: z.number(),
      perQuery: z.record(z.string(), z.number()),
    }),
  ),
  briefs: z.array(
    z.object({
      daysAgo: z.number().int().nonnegative(),
      mentionsSeen: z.number().int(),
      relevantCount: z.number().int(),
      overview: z.string().nullable(),
      groups: z.array(
        z.object({
          label: z.string(),
          summary: z.string().nullable(),
          mentions: z.array(z.number().int()),
        }),
      ),
      actions: z.array(
        z.object({
          mention: z.number().int(),
          reason: z.string().nullable(),
        }),
      ),
      quiet: z.boolean(),
    }),
  ),
  suggestions: z.array(
    z.object({
      term: z.string(),
      group: z.enum(KEYWORD_GROUPS),
      estMonthlyCost: z.number(),
    }),
  ),
  spike: z.object({
    minutesAgo: z.number().int().nonnegative(),
    windowMinutes: z.number().int().positive(),
    openHours: z.number().int().positive(),
    label: z.string(),
  }),
});
