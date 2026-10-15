import type { Capability, McpScope } from './types.ts';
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
export const X_MIN_PAGE_SIZE = 10;
export const X_MAX_PAGE_SIZE = 100;
export const X_RECENT_SEARCH_MINUTES = 10_080;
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

export const QUEUE_NAMES = [
  'poll-source',
  'classify',
  'alerts',
  'briefs',
  'suggestions',
] as const;
export const SUGGEST_INTERVAL_DAYS = 7;

export const MICROS_PER_USD = 1_000_000;
export const NANOS_PER_MICRO = 1000;
export const COUNTER_TTL_SECONDS = 40 * 24 * 60 * 60;
export const RESERVE_SCRIPT = `
local used = tonumber(redis.call('GET', KEYS[1]))
if used + tonumber(ARGV[1]) > tonumber(ARGV[2]) then return 0 end
redis.call('INCRBY', KEYS[1], ARGV[1])
return 1
`;

export const RAISE_SCRIPT = `
local used = tonumber(redis.call('GET', KEYS[1]) or '-1')
if used < tonumber(ARGV[1]) then
  redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
end
return 1
`;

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
export const LEGACY_SETTINGS_PROVENANCE = 'instance-settings';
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
export const SETTINGS_ROW_ID = 'instance';
export const DEFAULT_WORKSPACE_ID = '00000000-0000-4000-8000-000000000001';
export const WORKSPACE_STATUSES = ['active', 'suspended'] as const;
export const WORKSPACE_ROLES = ['owner', 'admin', 'member'] as const;
export const CLAIM_TOKEN_PURPOSES = ['bootstrap', 'legacy-claim'] as const;
export const PASSWORD_RESET_PURPOSE = 'password-reset';
export const ACCOUNT_TOKEN_PURPOSES = [
  ...CLAIM_TOKEN_PURPOSES,
  PASSWORD_RESET_PURPOSE,
] as const;
export const MCP_SCOPES = ['read', 'triage', 'linear-write'] as const;
export const LEGACY_SETTINGS_CONTEXT = `${SETTINGS_SECRET_PURPOSE}:${BOUND_SECRET_VERSION}:${SETTINGS_ROW_ID}`;
export const SETTINGS_KEYS = [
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
  'LLM_PRICE_INPUT_PER_MTOK',
  'LLM_PRICE_OUTPUT_PER_MTOK',
  'TYPESAFE_API_KEY',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'BRIEF_FROM',
  'BRIEF_TO',
] as const;
export const UNREADABLE_SETTINGS = 'stored settings could not be decrypted';
export const SETTINGS_LOCK_KEY = 'settings:workspace';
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
export const BOOTSTRAP_LOCK = 'accounts:bootstrap';
export const AUTH_RATE_WINDOW_SECONDS = 15 * 60;
export const AUTH_RATE_GLOBAL_MAX = 100;
export const AUTH_RATE_IDENTITY_MAX = 10;
export const AUTH_RATE_ADDRESS_MAX = 20;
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
export const ACCOUNT_EMAIL_LOCK_PREFIX = 'accounts:email:';
