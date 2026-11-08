import type { AuthRateOperation, Capability, McpScope } from './types.ts';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MS_PER_SECOND = 1000;
export const MAX_TIMER_MS = 2_147_483_647;
export const MAX_DATE_SECONDS = 8_640_000_000_000;
export const HN_MAX_HITS_PER_PAGE = 1000;
export const SECONDS_PER_MINUTE = 60;
export const SECONDS_PER_HOUR = 3600;
export const MINUTES_PER_DAY = 1440;
export const MINUTES_PER_HOUR = 60;
export const X_HANDLE_CHARACTERS = 'A-Za-z0-9_';
export const X_HANDLE_PATTERN = `[${X_HANDLE_CHARACTERS}]{1,15}`;
export const UNLABELLED = 'unlabelled';
export const SOURCE_USER_AGENT = 'openlisten';

export const GITHUB_MAX_PAGE_SIZE = 100;
export const GITHUB_MAX_SEARCH_RESULTS = 1000;
export const BLUESKY_MAX_PAGE_SIZE = 100;
export const GITHUB_MIN_BACKOFF_MS = 60_000;
export const MIN_POLL_INTERVAL_MINUTES = 5;
export const MAX_POLL_INTERVAL_MINUTES = 1440;
export const SPIKE_WEIGHT_MAX = 5;
export const MENTION_STATES = ['open', 'handled', 'dismissed'] as const;
export const X_MIN_PAGE_SIZE = 10;
export const X_MAX_PAGE_SIZE = 100;
export const X_RECENT_SEARCH_MINUTES = 10_080;
export const BRIEF_MAX_MENTIONS_CEILING = 500;
export const BRIEF_LOOKBACK_DAYS_CEILING = 30;
export const SUGGEST_MAX_POSTS_CEILING = 200;
export const SUGGEST_POST_CHARS_FLOOR = 50;
export const SUGGEST_POST_CHARS_CEILING = 2000;
export const SUGGEST_MAX_TERMS_CEILING = 20;
export const LLM_MAX_OUTPUT_TOKENS_FLOOR = 256;
export const LLM_MAX_OUTPUT_TOKENS_CEILING = 64_000;
export const DEFAULT_JEV_MODEL = 'jev-1.13.0';
export const DEFAULT_SPEND_LIMIT_USD = 100;
export const X_PREVIEW_MEMORY_MAX_HOURS = 168;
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
export const LOG_FORMATS = ['json', 'pretty'] as const;
export const LLM_PROVIDERS = ['openai', 'anthropic', 'ollama'] as const;
export const LLM_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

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

export const SENTIMENTS = ['positive', 'neutral', 'negative', 'angry'] as const;

export const BATCH_FAMILIES = ['classify', 'alerts'] as const;
export const EXECUTION_STATES = ['running', 'finished', 'uncertain'] as const;
export const OAUTH_PROVIDERS = ['slack', 'discord', 'linear'] as const;
export const CONNECTION_STATES = [
  'active',
  'needs-reconnect',
  'disconnected',
] as const;
export const CONNECTION_REFRESH_STATES = [
  'idle',
  'running',
  'uncertain',
] as const;
export const CLEANUP_SOURCE_KINDS = ['intent', 'connection'] as const;
export const CLEANUP_OPERATIONS = [
  'slack-manual',
  'discord-webhook-delete',
  'linear-revoke',
] as const;
export const CLEANUP_STATES = [
  'pending',
  'running',
  'succeeded',
  'manual',
  'uncertain',
] as const;
export const CLEANUP_MANUAL_REASONS = [
  'manual-required',
  'shared-authorization',
  'scope-unavailable',
  'expired',
  'attempts-exhausted',
  'provider-refused',
] as const;
export const CLEANUP_UNCERTAIN_REASON = 'ambiguous-result';
export const CLEANUP_TARGET_MAX = 512;
export const OAUTH_INTENT_STATES = [
  'pending',
  'exchanging',
  'staged',
  'activated',
  'cancelled',
  'expired',
  'failed',
  'uncertain',
] as const;
export const HELD_REASONS = ['quarantined', 'uncertain'] as const;
export const PROJECT_JOB_KINDS = [
  'build',
  'deliver',
  'spike',
  'suggest',
] as const;
export const PROJECT_RUN_STATES = [
  'reserved',
  'running',
  'retrying',
  'succeeded',
  'noop',
  'stopped',
  'stale',
  'failed_provider',
  'failed_other',
  'uncertain',
  'cancelled',
] as const;
export const PROJECT_RUN_DISPOSITIONS = ['released', 'quarantined'] as const;
export const QUEUE_NAMES = [
  'poll-source',
  'classify',
  'alerts',
  'spikes',
  'briefs',
  'suggestions',
] as const;
export const SUGGEST_INTERVAL_DAYS = 7;

export const MICROS_PER_USD = 1_000_000;
export const NANOS_PER_MICRO = 1000;
export const MAX_BUDGET_MICROS = 999_999_999_999;
export const RESERVATION_STATES = ['open', 'settled', 'released'] as const;
export const COST_BASES = ['reported', 'conservative', 'recovered'] as const;
export const RESERVATION_RECOVERY_MS = 60 * 60 * 1000;
export const RESERVATION_RECOVERY_BATCH = 50;
export const RESERVATION_PRUNE_BATCH = 500;
export const RESERVATION_RETENTION_MONTHS = 2;

export const LINK = /https?:\/\/\S+/g;

export const REDACTED = '[redacted]';
export const SECRET_KEY =
  /pass(word)?|secret|token|jwt|authorization|cookie|credential|api[-_]?key|encryption[-_]?key|webhook[-_]?url|bearer|session|^(database|redis)_url$/i;

export const MIGRATIONS_FOLDER = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../drizzle',
);
export const MIGRATION_LOCK_ID = 7_201_455_011;

export const DEFAULT_PACKS_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../packs',
);
export const ROOT_ENV_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../.env',
);
export const SEMVER_PART = '(?:0|[1-9][0-9]*)';
export const PRERELEASE_PART = '(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)';

export const X_MAX_USERS_PER_LOOKUP = 100;

export const ENCRYPTION_ALGORITHM = 'aes-256-gcm';
export const ENCRYPTION_KEY_BYTES = 32;
export const ENCRYPTION_IV_BYTES = 12;
export const ENCRYPTION_TAG_BYTES = 16;
export const ENCRYPTED_SECRET_VERSION = 'v1';
export const BOUND_SECRET_VERSION = 'v2';
export const SETTINGS_SECRET_PURPOSE = 'openlisten:settings';
export const WORKSPACE_SETTINGS_PURPOSE = 'openlisten:workspace-settings';
export const ROUTE_SECRET_PURPOSE = 'openlisten:route';
export const ADMIN_SECRETS_PURPOSE = 'openlisten:admin-settings';
export const OAUTH_APPLICATION_PURPOSE = 'openlisten:oauth-application';
export const OAUTH_APPLICATION_LOCK_PREFIX = 'oauth-applications:';
export const OAUTH_CLIENT_ID_MAX = 255;
export const OAUTH_CLIENT_SECRET_MAX = 512;
export const OAUTH_APPLICATION_SAVED = 'oauth-application.save';
export const OAUTH_APPLICATION_TARGET = 'oauth-application';
export const OAUTH_INTENT_PURPOSE = 'openlisten:oauth-intent';
export const OAUTH_INTENT_PAYLOAD_VERSION = 1;
export const OAUTH_STATE_BYTES = 32;
export const OAUTH_VERIFIER_BYTES = 32;
export const OAUTH_AUTHORIZE_MS = 10 * 60_000;
export const OAUTH_STAGED_MS = 30 * 60_000;
export const OAUTH_RETAINED_GRANT_MS = 30 * 24 * 60 * 60_000;
export const OAUTH_PENDING_MAX = 5;
export const OAUTH_INTENT_LOCK_PREFIX = 'oauth-intents:';
export const OAUTH_REQUEST_TIMEOUT_MS = 10_000;
export const DISCORD_ISSUER = 'https://discord.com';
export const DESTINATION_DETAILS_PURPOSE = 'openlisten:destination-details';
export const DESTINATION_CREDENTIALS_PURPOSE =
  'openlisten:destination-credentials';
export const DESTINATION_PREVIOUS_CREDENTIALS_PURPOSE =
  'openlisten:destination-previous-credentials';
export const DESTINATION_CONNECTION_LOCK_PREFIX = 'destination-connection:';
export const LINEAR_PAYLOAD_VERSION = 1;
export const MILLISECONDS_PER_SECOND = 1000;
export const LINEAR_REFRESH_SKEW_MS = 5 * 60_000;
export const LINEAR_PREVIOUS_CREDENTIALS_MS = 30 * 60_000;
export const LINEAR_TEAM_SELECTION_MAX_AGE_MS = 5 * 60_000;
export const LINEAR_TEAMS_LISTED_MAX = 500;
export const LINEAR_FINISH_ATTEMPTS = 3;
export const LINEAR_PREVIOUS_PRUNE_BATCH = 100;
export const LINEAR_REQUEST_MARGIN_MS = 5000;
export const LINEAR_GRANT_REJECTED_STATUS = 401;
export const LINEAR_ABANDONED_EVIDENCE_MS = 30 * 24 * 60 * 60_000;
export const ABANDONED_EVIDENCE_PRUNE_BATCH = 100;
export const LINEAR_RECEIPT_RETENTION_MS = 30 * 24 * 60 * 60_000;
export const LINEAR_RECEIPT_PRUNE_BATCH = 500;
export const DESTINATION_REMOVAL_EVIDENCE_MS = 30 * 24 * 60 * 60_000;
export const REMOVAL_EVIDENCE_PRUNE_BATCH = 100;
export const REMOVAL_EVIDENCE_REASONS = ['no-key', 'unreadable'] as const;
export const DESTINATION_ABANDONED_PURPOSE =
  'openlisten:destination-abandoned-credentials';
export const ABANDONED_EVIDENCE_ROLES = [
  'initial-current',
  'initial-previous',
  'late-current',
  'late-previous',
] as const;
export const LINEAR_REFRESH_OUTCOMES = [
  'granted',
  'grant-rejected',
  'client-rejected',
  'retry',
  'uncertain',
] as const;
export const LINEAR_READ_OPERATIONS = [
  'attachment-lookup',
  'issue-lookup',
  'team-test',
] as const;
export const LINEAR_MUTATION_OPERATIONS = [
  'issue-create',
  'attachment-create',
] as const;
export const LINEAR_REQUEST_OPERATIONS = [
  ...LINEAR_READ_OPERATIONS,
  ...LINEAR_MUTATION_OPERATIONS,
] as const;
export const DESTINATION_REQUEST_STATES = [
  'running',
  'finished',
  'uncertain',
] as const;
export const LINEAR_HOST = 'linear.app';
export const PROVIDER_CLEANUP_PURPOSE = 'openlisten:provider-cleanup';
export const PROVIDER_CLEANUP_DEADLINE_MS = 24 * 60 * 60_000;
export const OAUTH_EXPIRY_BATCH = 50;
export const RETAINED_GRANT_PRUNE_BATCH = 100;
export const PROVIDER_CLEANUP_BATCH = 3;
export const PROVIDER_CLEANUP_INSPECTIONS = 50;
export const PROVIDER_CLEANUP_LISTED = 20;
export const PROVIDER_CLEANUP_MAX_ATTEMPTS = 5;
export const PROVIDER_CLEANUP_BACKOFF_MS = 60_000;
export const DESTINATION_CONNECTED = 'destination.connect';
export const DESTINATION_TARGET = 'route';
export const DESTINATION_DISCONNECTED = 'destination.disconnect';
export const DESTINATION_ABANDONED = 'destination.abandoned';
export const DESTINATION_EVIDENCE_DISPOSED = 'destination.evidence-disposed';
export const DESTINATION_REMOVED_UNREADABLE = 'destination.removed-unreadable';
export const CONNECT_GRANT_DISPOSED = 'destination.connect-grant-disposed';
export const DESTINATION_REMOVAL_EVIDENCE_DISPOSED =
  'destination.removal-evidence-disposed';
export const DISCORD_WEBHOOK_PATH =
  /^\/api\/webhooks\/([0-9]{1,20})\/([A-Za-z0-9_-]+)$/;
export const OAUTH_CLEANUP_OPERATIONS = {
  slack: 'slack-manual',
  discord: 'discord-webhook-delete',
  linear: 'linear-revoke',
} as const;
export const OAUTH_AUTHORIZE = {
  slack: {
    url: 'https://slack.com/oauth/v2/authorize',
    scope: 'incoming-webhook',
  },
  discord: {
    url: 'https://discord.com/oauth2/authorize',
    scope: 'webhook.incoming',
  },
  linear: {
    url: 'https://linear.app/oauth/authorize',
    scope: 'read,issues:create',
  },
} as const;
export const MAX_TCP_PORT = 65535;
export const DELIVERY_STATUSES = [
  'pending',
  'sent',
  'failed',
  'retrying',
] as const;
export const BRIEF_QUIET_DAY_MODES = ['send', 'skip'] as const;
export const BRIEF_MAX_ACTIONS = 3;
export const KEYWORD_GROUPS = [
  'brand',
  'handle',
  'misspelling',
  'founder',
  'competitor',
  'complaint_phrase',
  'negative',
] as const;
export const ISO_DATE_LOCALE = 'en-CA';
export const MAX_PORT = 65_535;
export const RELEVANCE_MAX = 100;
export const CAP_COLUMNS = { x: 'xCapUsd', llm: 'llmBudgetUsd' } as const;
export const SETTINGS_ROW_ID = 'admin';
export const DEFAULT_WORKSPACE_ID = '00000000-0000-4000-8000-000000000001';
export const WORKSPACE_STATUSES = ['active', 'suspended', 'deleting'] as const;
export const DELETE_BLOCKERS = [
  'destinations',
  'connecting',
  'cleanup',
  'linear',
] as const;
export const WORKSPACE_DELETED = 'workspace.deleted';
export const PROJECT_DELETED = 'project.deleted';
export const ACCOUNT_DELETED = 'account.deleted';
export const ACCOUNT_DELETE_ATTEMPTS = 3;
export const PLAN_IDS = ['unlimited', 'free'] as const;
export const LIMITED_PLAN_IDS = ['free'] as const;
export const DEFAULT_PLAN_LIMITS = {
  free: {
    maxProjects: 1,
    maxKeywords: 10,
    pollFloorMinutes: 60,
    retentionDays: 30,
    idlePauseDays: 14,
  },
} as const;
export const DEFAULT_SIGNUP_SETTINGS = {
  open: false,
  plan: 'free',
  maxWorkspaces: 50,
} as const;
export const PLAN_LIMIT_CEILING = 100_000;
export const WORKSPACE_ACTIVITY_MS = 60 * 60_000;
export const WORKSPACE_ROLES = ['owner', 'admin', 'member'] as const;
export const CLAIM_TOKEN_PURPOSES = ['bootstrap'] as const;
export const PASSWORD_RESET_PURPOSE = 'password-reset';
export const RECOVERY_PURPOSE = 'recovery';
export const EMAIL_VERIFICATION_PURPOSE = 'email-verification';
export const USER_TOKEN_PURPOSES = [
  PASSWORD_RESET_PURPOSE,
  EMAIL_VERIFICATION_PURPOSE,
] as const;
export const ACCOUNT_TOKEN_PURPOSES = [
  ...CLAIM_TOKEN_PURPOSES,
  ...USER_TOKEN_PURPOSES,
  RECOVERY_PURPOSE,
] as const;
export const ACCOUNT_MAIL_KINDS = ['reset', 'verify'] as const;
export const VERIFY_LINK_MS = 24 * 60 * 60_000;
export const VERIFY_LIVE_LINKS_MAX = 3;
export const VERIFY_PAGE_PATH = '/verify';
export const UNVERIFIED_ACCOUNT_MS = 7 * 24 * 60 * 60_000;
export const SIGNUP_WORKSPACE_NAME = 'My workspace';
export const SIGNUP_LOCK = 'accounts:signup';
export const ACCOUNT_MAIL_STATES = [
  'pending',
  'sending',
  'sent',
  'failed',
  'skipped',
] as const;
export const MCP_SCOPES = ['read', 'triage', 'linear-write'] as const;
export const MCP_TOKEN_PREFIX = 'olt_';
export const MCP_TOKEN_BYTES = 32;
export const MCP_TOKEN_ENCODED_LENGTH = Math.ceil((MCP_TOKEN_BYTES * 8) / 6);
export const MCP_TOKEN_NAME_MAX = 80;
export const WORKSPACE_NAME_MAX = 80;
export const MCP_TOKEN_LIFETIMES = [7, 30, 90] as const;
export const MCP_TOKEN_DEFAULT_DAYS = 90;
export const MCP_TOKEN_LAST_USED_MS = 60_000;
export const MCP_TOKEN_LOCK_PREFIX = 'mcp-tokens:';
export const MCP_MAX_WORKSPACE_TOKENS = 20;
export const MCP_TOKEN_ISSUED = 'mcp-token.issue';
export const MCP_TOKEN_REVOKED = 'mcp-token.revoke';
export const MCP_TOKEN_TARGET = 'mcp-token';
export const MCP_PASSWORD_FILE_BYTES = 1024;
export const MCP_CLI_FAILED =
  'MCP token was not issued. Check the arguments, protected files, super admin account and workspace settings.';
export const MCP_CLI_ISSUED = 'MCP token saved to the protected output file';
export const MCP_CLI_LIMIT = `MCP token was not issued. This workspace already has ${String(MCP_MAX_WORKSPACE_TOKENS)} active tokens. Revoke one in Settings → MCP tokens, then try again.`;
export const MCP_CLI_DELIVERY_FAILED =
  'MCP token file could not be written. Revocation was requested; check the token id before retrying.';
export const ADMIN_SECRETS_CONTEXT = `${ADMIN_SECRETS_PURPOSE}:${BOUND_SECRET_VERSION}:${SETTINGS_ROW_ID}`;
export const UNVERIFIED_POSTGRES_SSL_MODES = ['require', 'allow', 'prefer'];
export const DATABASE_URL_PROTOCOL = /^postgres(ql)?$/;
export const REDIS_URL_PROTOCOL = /^rediss?$/;
export const INFRA_CONFIG_KEYS = [
  'DATABASE_URL',
  'REDIS_URL',
  'QUEUE_PREFIX',
  'APP_URL',
  'TRUSTED_PROXY',
  'LOG_LEVEL',
  'LOG_FORMAT',
  'MCP_HOST',
  'MCP_PORT',
  'MCP_ALLOWED_ORIGINS',
  'MCP_PUBLIC_URL',
  'ENCRYPTION_KEY',
] as const;
export const ADMIN_CONFIG_KEYS = [
  'X_PREVIEW_CACHE_TTL_SECONDS',
  'X_PREVIEW_MEMORY_HOURS',
  'HN_HITS_PER_PAGE',
  'HN_REQUEST_TIMEOUT_MS',
  'HN_INITIAL_LOOKBACK_HOURS',
  'X_INITIAL_LOOKBACK_HOURS',
  'X_MAX_RESULTS',
  'X_REQUEST_TIMEOUT_MS',
  'LLM_REQUEST_TIMEOUT_MS',
  'CLASSIFY_CONCURRENCY',
  'JEV_REQUEST_TIMEOUT_MS',
  'JEV_CONCURRENCY',
  'SPIKE_CHECK_MINUTES',
  'BRIEF_TICK_MINUTES',
  'OUTPUT_REQUEST_TIMEOUT_MS',
  'OUTPUT_JOB_BUDGET_MS',
  'REDDIT_PAGE_SIZE',
  'REDDIT_REQUEST_TIMEOUT_MS',
  'REDDIT_INITIAL_LOOKBACK_HOURS',
  'REDDIT_MAX_WAIT_MS',
  'REDDIT_RETRY_ATTEMPTS',
  'REGION_PACKS',
  'WORKER_POLL_CONCURRENCY',
  'WORKER_WORKSPACE_CONCURRENCY',
  'POLL_JOB_ATTEMPTS',
  'POLL_BACKOFF_MS',
  'POLL_LOCK_SECONDS',
  'SCHEDULE_SYNC_SECONDS',
  'ALERTS_BATCH_SIZE',
  'CLASSIFY_BATCH_SIZE',
  'SEARCH_OVERLAP_MINUTES',
  'RSS_REQUEST_TIMEOUT_MS',
  'LOBSTERS_REQUEST_TIMEOUT_MS',
  'GITHUB_PAGE_SIZE',
  'GITHUB_REQUEST_TIMEOUT_MS',
  'GITHUB_INITIAL_LOOKBACK_HOURS',
  'GITHUB_RETRY_ATTEMPTS',
  'GITHUB_BACKOFF_MS',
  'GITHUB_MAX_BACKOFF_MS',
  'BLUESKY_SERVICE_URL',
  'BLUESKY_PAGE_SIZE',
  'BLUESKY_REQUEST_TIMEOUT_MS',
  'BLUESKY_INITIAL_LOOKBACK_HOURS',
] as const;
export const PRICE_CONFIG_KEYS = [
  'X_PRICE_PER_POST_READ',
  'X_PRICE_PER_USER_READ',
  'JEV_PRICE_PER_MTOK',
  'LLM_PRICE_INPUT_PER_MTOK',
  'LLM_PRICE_OUTPUT_PER_MTOK',
] as const;
export const WORKSPACE_CONFIG_KEYS = [
  'X_BEARER_TOKEN',
  'REDDIT_CLIENT_ID',
  'REDDIT_CLIENT_SECRET',
  'REDDIT_USERNAME',
  'REDDIT_PASSWORD',
  'REDDIT_USER_AGENT',
  'GITHUB_TOKEN',
  'BLUESKY_HANDLE',
  'BLUESKY_APP_PASSWORD',
  'LLM_PROVIDER',
  'LLM_MODEL',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'OLLAMA_BASE_URL',
  'LLM_EFFORT',
  'LLM_MAX_OUTPUT_TOKENS',
  'TYPESAFE_API_KEY',
  'JEV_MODEL',
  'JEV_MIN_LABEL_CONFIDENCE',
  'SUMMARY_MIN_RELEVANCE',
  'X_MONTHLY_CAP_USD',
  'LLM_MONTHLY_BUDGET_USD',
  'BUDGET_WARNING_PERCENT',
  'POLL_INTERVAL_MINUTES',
  'X_POLL_INTERVAL_MINUTES',
  'X_SURGE_POLL_INTERVAL_MINUTES',
  'X_QUERY_LANGUAGES',
  'X_PREVIEW_MAX_RESULTS',
  'X_PREVIEW_SAMPLE_MINUTES',
  'SPIKE_WINDOW_MINUTES',
  'SPIKE_MIN_MENTIONS',
  'SPIKE_MIN_AUTHORS',
  'SPIKE_BASELINE_MULTIPLIER',
  'SPIKE_BASELINE_DAYS',
  'SPIKE_CEO_TAG_WEIGHT',
  'SPIKE_SURGE_HOURS',
  'SPIKE_MIN_RELEVANCE',
  'SPIKE_WEIGHT_BUG',
  'SPIKE_WEIGHT_COMPLAINT',
  'SPIKE_WEIGHT_QUESTION',
  'SPIKE_WEIGHT_FEATURE_REQUEST',
  'SPIKE_WEIGHT_COMPETITOR_MENTION',
  'SPIKE_WEIGHT_LEAD',
  'SPIKE_WEIGHT_PRAISE',
  'SPIKE_WEIGHT_OTHER',
  'BRIEF_TIME',
  'BRIEF_TIMEZONE',
  'BRIEF_QUIET_DAY',
  'BRIEF_MIN_RELEVANCE',
  'BRIEF_MAX_MENTIONS',
  'BRIEF_LOOKBACK_DAYS',
  'SUGGEST_MAX_POSTS',
  'SUGGEST_POST_CHARS',
  'SUGGEST_MAX_TERMS',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'BRIEF_FROM',
  'BRIEF_TO',
] as const;
export const ADMIN_MAXIMA = [
  ['X_MONTHLY_CAP_USD', 'X_MONTHLY_CAP_MAX_USD'],
  ['LLM_MONTHLY_BUDGET_USD', 'LLM_MONTHLY_BUDGET_MAX_USD'],
  ['BRIEF_MAX_MENTIONS', 'BRIEF_MAX_MENTIONS_LIMIT'],
  ['BRIEF_LOOKBACK_DAYS', 'BRIEF_LOOKBACK_DAYS_LIMIT'],
  ['SUGGEST_MAX_POSTS', 'SUGGEST_MAX_POSTS_LIMIT'],
  ['SUGGEST_POST_CHARS', 'SUGGEST_POST_CHARS_LIMIT'],
  ['SUGGEST_MAX_TERMS', 'SUGGEST_MAX_TERMS_LIMIT'],
  ['X_PREVIEW_MAX_RESULTS', 'X_PREVIEW_MAX_RESULTS_LIMIT'],
  ['X_PREVIEW_SAMPLE_MINUTES', 'X_PREVIEW_SAMPLE_MINUTES_LIMIT'],
  ['LLM_MAX_OUTPUT_TOKENS', 'LLM_MAX_OUTPUT_TOKENS_LIMIT'],
] as const;
export const ADMIN_MINIMA = [
  ['POLL_INTERVAL_MINUTES', 'POLL_INTERVAL_FLOOR_MINUTES'],
  ['X_POLL_INTERVAL_MINUTES', 'POLL_INTERVAL_FLOOR_MINUTES'],
  ['X_SURGE_POLL_INTERVAL_MINUTES', 'POLL_INTERVAL_FLOOR_MINUTES'],
] as const;
export const UNREADABLE_SETTINGS = 'stored settings could not be decrypted';
export const SETTINGS_LOCK_KEY = 'settings:workspace';
export const ADMIN_SETTINGS_LOCK_KEY = 'settings:admin';
export const SECRET_SETTINGS_KEYS = [
  'X_BEARER_TOKEN',
  'REDDIT_CLIENT_SECRET',
  'REDDIT_PASSWORD',
  'GITHUB_TOKEN',
  'BLUESKY_APP_PASSWORD',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'TYPESAFE_API_KEY',
  'SMTP_PASSWORD',
] as const;
export const SMTP_SERVER_KEYS = [
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
] as const;
export const SYSTEM_EMAIL_SERVER_KEYS = ['host', 'port', 'user'] as const;
export const RETIRED_SETTINGS_KEYS = ['SMTP_SECURE'] as const;
export const SETTINGS_KEYS = [
  ...WORKSPACE_CONFIG_KEYS,
  ...PRICE_CONFIG_KEYS,
] as const;
export const WORKSPACE_PLAIN_KEYS = WORKSPACE_CONFIG_KEYS.filter(
  (
    key,
  ): key is Exclude<
    (typeof WORKSPACE_CONFIG_KEYS)[number],
    (typeof SECRET_SETTINGS_KEYS)[number]
  > => !SECRET_SETTINGS_KEYS.some((secret) => secret === key),
);

export const PASSWORD_SCRYPT_N = 65_536;
export const PASSWORD_SCRYPT_R = 8;
export const PASSWORD_SCRYPT_P = 1;
export const PASSWORD_SCRYPT_MAXMEM = 128 * 1024 * 1024;
export const PASSWORD_HASH_BYTES = 32;
export const PASSWORD_SALT_BYTES = 16;
export const PASSWORD_HASH_CONCURRENCY = 2;
export const PASSWORD_HASH_QUEUE_MAX = 32;
export const PASSWORD_HASH_VERSION = '1';
export const PASSWORD_SCRYPT_MIN_N = 16_384;
export const PASSWORD_SCRYPT_MAX_N = 65_536;
export const PASSWORD_SCRYPT_MIN_R = 1;
export const PASSWORD_SCRYPT_MAX_R = 8;
export const PASSWORD_SCRYPT_MIN_P = 1;
export const PASSWORD_SCRYPT_MAX_P = 2;
export const PASSWORD_SCRYPT_MAX_WORK = 1_048_576;
export const PASSWORD_HASH_ENCODED_MAX = 128;
export const ACCOUNT_EMAIL_MAX_LENGTH = 254;
export const ACCOUNT_ADDRESS_MAX_LENGTH = 256;
export const ACCOUNT_TOKEN_LENGTH = 43;
export const ACCOUNT_WEB_NAMESPACE = 'web:accounts';
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
export const ACCOUNT_TOKEN_BYTES = 32;
export const ACCOUNT_SESSION_DAYS = 7;
export const ACCOUNT_SESSION_MS =
  ACCOUNT_SESSION_DAYS * MINUTES_PER_DAY * SECONDS_PER_MINUTE * MS_PER_SECOND;
export const ACCOUNT_LINK_MS = SECONDS_PER_HOUR * MS_PER_SECOND;
export const SETUP_CODE_MS = 24 * ACCOUNT_LINK_MS;
export const SETUP_SECRET_MS = 24 * ACCOUNT_LINK_MS;
export const SETUP_SECRET_VERSION_MAX = 2_147_483_647;
export const SETUP_SECRET_KEYS = [
  'SETUP_SECRET',
  'SETUP_SECRET_VERSION',
] as const;
export const SETUP_PAGE_PATH = '/bootstrap';
export const MISSING_SCHEMA_CODES = ['42P01', '42703'] as const;
export const SETUP_NOTICES = {
  issued: 'Openlisten setup: open the setup page and enter this setup code',
  live: 'Openlisten setup: a setup code is already live. Use the code from the earlier log, or restart after it expires',
  waiting: 'Openlisten setup: waiting for the configured setup secret',
  deferred:
    'Openlisten setup: a setup code is still live. Restart Openlisten after it expires to use the configured setup secret',
  expired:
    'Openlisten setup: the configured setup secret has expired. Set a fresh SETUP_SECRET and a higher SETUP_SECRET_VERSION',
  used: 'Openlisten setup: the configured setup secret was already used or revoked. Set a fresh SETUP_SECRET and a higher SETUP_SECRET_VERSION',
  reused:
    'Openlisten setup: this SETUP_SECRET was used before. Set a fresh SETUP_SECRET and a higher SETUP_SECRET_VERSION',
  missing:
    'Openlisten setup: SETUP_SECRET is missing from the configuration, so setup is unavailable',
  stale: 'Openlisten setup: an older SETUP_SECRET_VERSION was refused',
  conflict:
    'Openlisten setup: SETUP_SECRET changed without a higher SETUP_SECRET_VERSION',
  invalidSecret: 'Openlisten setup: SETUP_SECRET is not a valid setup secret',
  invalidVersion:
    'Openlisten setup: SETUP_SECRET_VERSION must be a whole number from 1 to 2147483647',
  complete: 'Openlisten setup is complete. Remove these settings',
  notMigrated:
    'Openlisten setup check skipped: the database is not migrated yet',
  failed: 'Openlisten setup check failed',
} as const;
export const BOOTSTRAP_LOCK = 'accounts:bootstrap';
export const RECIPIENT_LOCK = 'accounts:recipient:';
export const PAID_OPERATIONS = [
  'x-recent-search',
  'x-handle-lookup',
  'llm-classify',
  'llm-summary',
  'llm-brief',
  'llm-keyword-discovery',
  'llm-keyword-suggestions',
  'jev-classify',
] as const;
export const SUPER_ADMIN_LOCK = 'accounts:super-admins';
export const SAMPLE_LOCK_PREFIX = 'sample:';
export const RESET_MAIL_COOLDOWN_MS = 5 * 60 * MS_PER_SECOND;
export const RESET_MAIL_STALE_MS = 5 * 60 * MS_PER_SECOND;
export const RESET_MAIL_TIMEOUT_MS = 30 * MS_PER_SECOND;
export const RESET_MAIL_TICK_MS = 30 * MS_PER_SECOND;
export const RESET_MAIL_BATCH = 10;
export const RESET_MAIL_PRUNE_BATCH = 100;
export const RESET_MAIL_RETENTION_MS = 24 * 60 * 60 * MS_PER_SECOND;
export const RESET_PAGE_PATH = '/reset';
export const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'] as const;
export const RECOVERY_PAGE_PATH = '/recover';
export const RECOVERY_NOTICES = {
  issued:
    'Openlisten recovery: open the recovery page and enter this code with a super admin email',
  used: 'Openlisten recovery: this RECOVERY_VERSION already issued its code. Use the code from the earlier log, or raise RECOVERY_VERSION for a new one',
  invalidVersion:
    'Openlisten recovery: RECOVERY_VERSION must be a whole number from 1 to 2147483647',
  notReady: 'Openlisten recovery skipped: first-account setup is not complete',
  notMigrated:
    'Openlisten recovery check skipped: the database is not migrated yet',
  failed: 'Openlisten recovery check failed',
} as const;
export const AUTH_RATE_WINDOW_SECONDS = 15 * 60;
export const AUTH_RATE_GLOBAL_MAX = 100;
export const AUTH_RATE_IDENTITY_MAX = 10;
export const AUTH_RATE_ADDRESS_MAX = 20;
export const AUTH_RATE_IPV6_PREFIX_BITS = 64;
export const AUTH_RATE_OPERATIONS = [
  'bootstrap',
  'login',
  'signup',
  'verify',
  'step-up',
  'reset',
  'reset-request',
  'recover',
  'invite-inspect',
  'invite-accept',
] as const;
export const AUTH_RATE_FRESH_IDENTITY_OPERATIONS: readonly AuthRateOperation[] =
  ['login', 'step-up', 'reset-request'];
export const CAPABILITIES = [
  'read',
  'triage',
  'manage-project',
  'spend',
  'manage-settings',
  'manage-routes',
  'manage-members',
  'manage-ownership',
  'issue-mcp',
  'linear-write',
] as const;

export const CAPABILITY_SCOPES: Partial<Record<Capability, McpScope>> = {
  read: 'read',
  triage: 'triage',
  'linear-write': 'linear-write',
};

export const INVITATION_ROLES = ['member', 'admin'] as const;
export const INVITATION_TTL_DAYS = 7;
export const INVITATION_TTL_MS =
  INVITATION_TTL_DAYS * MINUTES_PER_DAY * SECONDS_PER_MINUTE * MS_PER_SECOND;
export const MEMBERS_LOCK_PREFIX = 'members:workspace:';

export const ADDRESS_CLASSES = ['refused', 'exception', 'public'] as const;
export const IANA_IPV4_SPECIAL_PURPOSE_REGISTRY: readonly (readonly [
  string,
  number,
  'refused' | 'exception',
])[] = [
  ['0.0.0.0', 8, 'refused'],
  ['10.0.0.0', 8, 'exception'],
  ['100.64.0.0', 10, 'exception'],
  ['127.0.0.0', 8, 'exception'],
  ['169.254.0.0', 16, 'refused'],
  ['172.16.0.0', 12, 'exception'],
  ['192.0.0.0', 24, 'refused'],
  ['192.0.2.0', 24, 'refused'],
  ['192.31.196.0', 24, 'refused'],
  ['192.52.193.0', 24, 'refused'],
  ['192.88.99.0', 24, 'refused'],
  ['192.168.0.0', 16, 'exception'],
  ['192.175.48.0', 24, 'refused'],
  ['198.18.0.0', 15, 'refused'],
  ['198.51.100.0', 24, 'refused'],
  ['203.0.113.0', 24, 'refused'],
  ['224.0.0.0', 4, 'refused'],
  ['240.0.0.0', 4, 'refused'],
];
export const IANA_IPV6_SPECIAL_PURPOSE_REGISTRY: readonly (readonly [
  string,
  number,
  'refused' | 'exception',
])[] = [
  ['::', 128, 'refused'],
  ['::1', 128, 'exception'],
  ['::', 96, 'refused'],
  ['64:ff9b:1::', 48, 'refused'],
  ['100::', 64, 'refused'],
  ['100:0:0:1::', 64, 'refused'],
  ['2001::', 23, 'refused'],
  ['2001:db8::', 32, 'refused'],
  ['2620:4f:8000::', 48, 'refused'],
  ['3fff::', 20, 'refused'],
  ['5f00::', 16, 'refused'],
  ['fc00::', 7, 'exception'],
  ['fe80::', 10, 'refused'],
  ['fec0::', 10, 'refused'],
  ['ff00::', 8, 'refused'],
];
export const IPV6_GLOBAL_UNICAST: readonly [string, number] = ['2000::', 3];
export const IPV4_EMBEDDED_IN_IPV6: readonly (readonly [string, number])[] = [
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
];
export const IPV6_6TO4: readonly [string, number] = ['2002::', 16];
export const CLOUD_METADATA_ADDRESSES = [
  '169.254.169.254',
  '169.254.170.2',
  '169.254.170.23',
  '100.100.100.200',
  '168.63.129.16',
  '192.0.0.192',
  'fd00:ec2::254',
  'fd00:ec2::23',
] as const;
export const IPV6_BYTES = 16;
export const IPV6_GROUPS = 8;
export const IPV6_GROUP_BYTES = 2;
export const BYTE_BITS = 8;
export const HEX_RADIX = 16;
export const IPV4_EMBEDDED_OFFSET = 12;
export const IPV6_6TO4_OFFSET = 2;
export const IPV4_BYTES = 4;
export const IPV4_VERSION = 4;
export const CIDR_PARTS = 2;
export const OUTBOUND_CROSS_ORIGIN_HEADERS = [
  'accept',
  'accept-language',
  'user-agent',
] as const;
export const IPV4_PREFIX_BITS = 32;
export const IPV6_PREFIX_BITS = 128;
export const OUTBOUND_EXCEPTION_KEEP_ALIVE_MS = 0;
export const OUTBOUND_EXCEPTION_CONNECTIONS = 1;
export const HTTP_PORT = 80;
export const HTTPS_PORT = 443;
export const SMTP_RELAY_PORT = 25;
export const SMTP_IMPLICIT_TLS_PORT = 465;
export const SMTP_SUBMISSION_PORT = 587;
export const DEFAULT_OUTBOUND_PORTS = {
  http: [HTTP_PORT],
  https: [HTTPS_PORT],
  smtp: [SMTP_RELAY_PORT, SMTP_IMPLICIT_TLS_PORT, SMTP_SUBMISSION_PORT],
} as const;
export const OUTBOUND_MAX_REDIRECTS = 3;
export const OUTBOUND_BODY_CHUNK_BYTES = 65_536;
export const OUTBOUND_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
export const MENTION_TEXT_MAX_LENGTH = 100_000;
export const REDIRECT_STATUSES = [301, 302, 303, 307, 308] as const;
export const OUTBOUND_MAX_DISPATCHERS = 256;
export const OUTBOUND_MAX_ORIGINS_PER_AGENT = 64;
export const OUTBOUND_CONNECTIONS_PER_ORIGIN = 8;
export const OUTBOUND_KEEP_ALIVE_MS = 10_000;
export const OUTBOUND_KEEP_ALIVE_MAX_MS = 60_000;
export const OUTBOUND_PURPOSES = [
  'public-read',
  'credentialed',
  'delivery',
  'provider-oauth',
] as const;
export const OUTBOUND_READ_METHODS = ['GET', 'HEAD'] as const;
export const OUTBOUND_REFUSAL_KINDS = [
  'address',
  'unresolved',
  'redirect',
  'insecure',
  'policy',
  'cancelled',
  'size',
] as const;
export const OUTBOUND_SCHEMES = ['http', 'https', 'smtp'] as const;
export const SMTP_TLS_MODES = ['implicit', 'starttls'] as const;
export const OUTBOUND_SCOPE_KINDS = ['workspace', 'admin'] as const;
export const NETWORK_EXCEPTION_TARGET = 'network-exception';
export const NETWORK_EXCEPTION_APPROVED = 'network-exception.approve';
export const NETWORK_EXCEPTION_REMOVED = 'network-exception.remove';
export const WORKSPACE_SETTINGS_TARGET = 'workspace-settings';
export const WORKSPACE_SETTINGS_RESET = 'workspace-settings.reset';
export const SETTINGS_RESET_EFFECT =
  'Saved keys and workspace defaults are cleared, and X sources stop. Projects, history and routes stay as they are.';
export const INVALID_ARGS_EXIT_CODE = 2;
export const MISSING_FILE_CODE = 'ENOENT';
export const UNKNOWN_ERROR_CODE = 'unknown';
export const NETWORK_EXCEPTION_LABEL_MAX = 80;
export const HOST_NAME_CHARACTERS = /^[^\s/\\@*%?#[\]:]+$/;
export const IPV4_MAPPED_PREFIX = '::ffff:';
export const BYTE_MASK = 0xff;

export const OWNER_ONLY_FILE_MODE = 0o600;
export const GROUP_WORLD_FILE_MODE = 0o077;
export const FAILURE_EXIT_CODE = 1;
export const SAFE_ERROR_NAMES = [
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ZodError',
  'PostgresError',
  'DrizzleQueryError',
  'AbortError',
] as const;
export const MCP_CLI_CLEANUP_FAILED = 'MCP token file cleanup failed';
export const MCP_CLI_REVOKE_FAILED = 'MCP token delivery compensation failed';

export const SAFE_NODE_ERROR_CODES = [
  'EACCES',
  'EADDRINUSE',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOENT',
  'ENOTDIR',
  'EISDIR',
  'EEXIST',
  'EPERM',
  'EBADF',
  'EIO',
  'ENOSPC',
  'ETIMEDOUT',
  'EPIPE',
  'ERR_INVALID_ARG_TYPE',
  'ERR_SERVER_NOT_RUNNING',
  'EOPENLISTENENVGUARD',
] as const;

export const MCP_CLI_FILE_FAILED = 'MCP token file delivery failed';

export const MCP_CLI_LOGGER_NAME = 'mcp-issue';
export const MCP_TOKEN_LISTED = 'mcp-token.list';
export const MCP_TOKEN_CREATE_FAILED = 'MCP token was not created';
export const PROTECTED_FILE_READ_FAILED =
  'Protected credential file could not be read';
