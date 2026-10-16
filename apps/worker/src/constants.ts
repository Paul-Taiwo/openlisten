import { X_HANDLE_CHARACTERS, X_HANDLE_PATTERN } from '@openlisten/core';

export const SYNC_SCHEDULER_ID = 'sync-schedules';
export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = 60_000;
export const SOURCE_SCHEDULER_PREFIX = 'source:';
export const DISPATCH_BATCHES = 50;
export const RELEASE_LOCK_SCRIPT =
  "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";
export const RENEW_LOCK_SCRIPT =
  "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('EXPIRE', KEYS[1], ARGV[2]) end return 0";
export const RENEWALS_PER_LEASE = 3;
export const CLASSIFY_ATTEMPTS = 2;
export const BUDGET_QUERY_KEY = 'classify';
export const JEV_QUERY_KEY = 'jev';
export const SUMMARY_QUERY_KEY = 'summary';
export const MS_PER_HOUR = 3_600_000;
export const MINUTES_PER_HOUR = 60;
export const SPIKE_TOP_POSTS = 5;
export const SPIKE_CHECK_SCHEDULER_ID = 'spike-check';
export const SPIKE_CHECK_JOB = 'spike-check';
export const HANDLE_CHARACTER = `[${X_HANDLE_CHARACTERS}]`;
export const NOT_HANDLE_CHARACTER = `[^${X_HANDLE_CHARACTERS}]`;
export const X_HANDLE_MENTION = new RegExp(
  `(?<!${HANDLE_CHARACTER})@(${X_HANDLE_PATTERN})(?!${HANDLE_CHARACTER})`,
  'g',
);
export const STORED_ALERT_INVALID = 'Stored spike alert is invalid';
export const BRIEF_QUERY_KEY = 'brief';
export const SUGGEST_QUERY_KEY = 'suggest';
export const SUGGEST_DISPATCH_JOB = 'dispatch';
export const SUGGEST_DISCOVER_JOB = 'discover';
export const SUGGEST_SCHEDULER_ID = 'keyword-suggestions';
export const EMAIL_DESTINATION = 'email';
export const BRIEFS_SCHEDULER_ID = 'daily-briefs';
export const BRIEFS_JOB = 'daily-briefs';
export const BRIEF_PERIOD_HOURS = 24;
export const BRIEF_SWITCH = ['on', 'off'] as const;
export const MS_PER_DAY = 86_400_000;
export const ISO_DATE_LENGTH = 10;
export const LATE_TICKS = 2;
export const HANDLE_PREFIX = '@';
export const IMPORT_REQUIRED =
  'Finish the settings upgrade. Run pnpm settings:import on the server.';
export const OPERATOR_SETTINGS_INVALID =
  'Instance settings are invalid. Fix them before the worker can run.';
export const ENV_KEYS_IGNORED =
  'Product settings in .env are ignored. Remove them; the app manages them now.';
