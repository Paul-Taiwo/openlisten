import {
  BATCH_FAMILIES,
  X_HANDLE_CHARACTERS,
  X_HANDLE_PATTERN,
} from '@openlisten/core';

export const SYNC_SCHEDULER_ID = 'sync-schedules';
export const MS_PER_SECOND = 1000;
export const CLASSIFY_TEXT_CHARS = 8000;
export const MS_PER_MINUTE = 60_000;
export const SOURCE_SCHEDULER_PREFIX = 'source:';
export const DISPATCH_BATCHES = 50;
export const DISPATCH_WORKSPACES_PER_TICK = 20;
export const OCCURRENCE_SEPARATOR = '|';
export const RUNNING_JOB_STATES = [
  'waiting',
  'delayed',
  'active',
  'prioritized',
  'waiting-children',
];
export const BATCH_COMPLETED_RETENTION = { age: 86_400, count: 1000 };
export const BATCH_FAILED_RETENTION = { age: 604_800 };
export const PROJECT_RETRY_AFTER_MS = 3_600_000;
export const MAX_PROJECT_FAILURES = 3;
export const PRUNE_SCAN_KEYS = 100;
export const PROJECT_JOB_FAMILIES = [
  'briefs',
  'spikes',
  'suggestions',
] as const;
export const PRUNE_HISTORY_ROWS = 500;
export const HISTORY_RETENTION_MS = 2_592_000_000;
export const OUTSTANDING_PRUNED_LOG =
  'Removed job slots for a deleted workspace';
export const REDRIVE_FAMILIES = [
  ...BATCH_FAMILIES,
  ...PROJECT_JOB_FAMILIES,
] as const;
export const REDRIVE_USAGE_LOG = `Pass --workspace <uuid> --family ${REDRIVE_FAMILIES.join('|')} [--project <uuid>] [--accept-uncertain]`;
export const PROJECT_FAMILY_KINDS = {
  briefs: ['build', 'deliver'],
  spikes: ['spike'],
  suggestions: ['suggest'],
} as const;
export const REDRIVE_DONE_LOG = 'Re-drove held work';
export const REDRIVE_MISMATCH_LOG =
  'That project is not in that workspace; nothing was changed';
export const RECOVERY_BATCHES_PER_WORKSPACE = 10;
export const RECOVERY_SCAN_AFTER_MS = 900_000;
export const RECOVERY_STATE_BUDGET_MS = 2000;
export const MAX_BATCH_FAILURES = 3;
export const RECOVERY_CLAIMED_LOG = 'Recovered a stranded batch';
export const TICK_WORKSPACES = 10;
export const TICK_PROJECTS_PER_WORKSPACE = 5;
export const TICK_SCAN_PROJECTS = 200;
export const OUTSTANDING_PER_WORKSPACE = 10;
export const ENQUEUE_GRACE_MS = 60_000;
export const TICK_CURSOR_TTL_SECONDS = 604_800;
export const PROJECT_JOB_PRIORITY = 10;
export const PROJECT_JOB_RETENTION = { age: 86_400, count: 1000 };
export const LIVE_JOB_STATES = [
  'waiting',
  'delayed',
  'active',
  'prioritized',
  'waiting-children',
  'failed',
];
export const RESERVE_OCCURRENCE_SCRIPT =
  "if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 1 then return 'held' end if redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[3]) then return 'full' end local t = redis.call('TIME') redis.call('HSET', KEYS[1], ARGV[1], ARGV[2] .. '|' .. (tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000))) return 'reserved'";
export const RELEASE_STALE_OCCURRENCE_SCRIPT =
  "local held = redis.call('HGET', KEYS[1], ARGV[1]) if held ~= ARGV[2] then return 0 end local t = redis.call('TIME') local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000) local at = tonumber(string.match(held, '|(%d+)$') or '0') if now - at < tonumber(ARGV[3]) then return 0 end return redis.call('HDEL', KEYS[1], ARGV[1])";
export const RELEASE_OCCURRENCE_SCRIPT =
  "if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then return redis.call('HDEL', KEYS[1], ARGV[1]) end return 0";
export const RELEASE_LOCK_SCRIPT =
  "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";
export const RENEW_LOCK_SCRIPT =
  "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('EXPIRE', KEYS[1], ARGV[2]) end return 0";
export const RENEW_LOCK_MS_SCRIPT =
  "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end return 0";
export const RENEWALS_PER_LEASE = 3;
export const CONTENTION_DELAY_MS = 2000;
export const CONTENTION_JITTER_MS = 3000;
export const FIXED_QUEUE_CONCURRENCY = 1;
export const KNOBS_LOCK_MS = 30_000;
export const STARTUP_LIMIT_ATTEMPTS = 60;
export const STARTUP_LIMIT_DELAY_MS = 1000;
export const FLEET_LIMITS_MISSING_LOG =
  'Queue limits could not be installed from healthy admin settings; the worker will not start work';
export const KNOBS_APPLIED_LOG =
  'Admin settings applied to queues and schedules';
export const WORKSPACE_CONTENDED_LOG =
  'Workspace is at its limit of jobs at once; its next jobs wait their turn';
const LEASE_NOW =
  "local t = redis.call('TIME') local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000) ";
const LEASE_EXPIRE_KEY =
  "local last = redis.call('ZRANGE', KEYS[1], -1, -1, 'WITHSCORES') if last[2] then redis.call('PEXPIREAT', KEYS[1], last[2]) end ";
export const ACQUIRE_LEASE_SCRIPT = `${LEASE_NOW}redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now) if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end redis.call('ZADD', KEYS[1], now + tonumber(ARGV[3]), ARGV[1]) ${LEASE_EXPIRE_KEY}return 1`;
export const RENEW_LEASE_SCRIPT = `${LEASE_NOW}local score = redis.call('ZSCORE', KEYS[1], ARGV[1]) if not score then return 0 end if tonumber(score) <= now then redis.call('ZREM', KEYS[1], ARGV[1]) ${LEASE_EXPIRE_KEY}return 0 end redis.call('ZADD', KEYS[1], 'XX', now + tonumber(ARGV[2]), ARGV[1]) ${LEASE_EXPIRE_KEY}return 1`;
export const RELEASE_LEASE_SCRIPT = `local removed = redis.call('ZREM', KEYS[1], ARGV[1]) ${LEASE_EXPIRE_KEY}return removed`;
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
export const BRIEF_BUILD_JOB = 'brief-build';
export const BRIEF_DELIVER_JOB = 'brief-deliver';
export const SPIKE_PROJECT_JOB = 'spike-project';
export const SPIKE_LATE_CHECKS = 2;
export const BRIEF_DELIVERY_RETRY_LOG =
  'Brief delivery will retry on a later check';
export const SPIKE_DELIVERY_RETRY_LOG =
  'Spike alert delivery will retry on a later check';
export const BRIEF_PERIOD_HOURS = 24;
export const BRIEF_SWITCH = ['on', 'off'] as const;
export const MS_PER_DAY = 86_400_000;
export const ISO_DATE_LENGTH = 10;
export const HANDLE_PREFIX = '@';
export const ADMIN_SETTINGS_INVALID =
  'Admin settings are invalid. Fix them before the worker can run.';
export const ENV_KEYS_IGNORED =
  'Product settings in .env are ignored. Remove them; the app manages them now.';
export const REGISTRY_MAX_WORKSPACES = 256;
export const DELIVERY_STOPPED_LOG =
  'Delivery stopped when the workspace lease was lost; it stays unsent for the next run';
export const UNCERTAIN_EXECUTION_LOG =
  'Work stopped in an unknown state; its mentions are held until a super admin re-drives them';
export const BOOKKEEPING_FAILED_LOG =
  'Could not record how a job ended; recovery will treat it as uncertain';
export const DELIVERY_BUDGET_LOG =
  'Delivery reached the job time budget; destinations not reached wait for the next run';
export const ALERTS_STOPPED_LOG =
  'Alerts stopped when the workspace lease was lost; undelivered mentions were released';
export const CLASSIFY_STOPPED_LOG =
  'Classification stopped when the workspace lease was lost; unfinished mentions were released';
export const WORKSPACE_LOAD_FAILED_LOG =
  'Workspace settings could not be loaded; other workspaces continue';
export const SCHEDULES_KEPT_LOG =
  'Schedules kept as they are for this workspace; its settings could not be loaded';
export const REGISTRY_BUILD_ATTEMPTS = 3;
export const DEFER_DELAY_MS = 5 * MS_PER_MINUTE;
export const MAX_DEFERRALS = 48;
export const SETTINGS_UNREADABLE_LOG =
  'Stored settings cannot be read; polling, classification and delivery are paused until they are fixed';
export const KEYS_LOCKED_LOG =
  'Saved keys are locked: set the same ENCRYPTION_KEY and restart. Polling, classification and delivery are paused for this workspace';
export const WORKSPACE_PAUSED_LOG =
  'Workspace is paused after going unused; its work resumes when a member comes back';
export const WORKSPACE_SUSPENDED_LOG =
  'Workspace is suspended; its work is skipped until it is reactivated';
export const CLASSIFICATION_ON_LOG = 'Settings applied; classification on';
export const CLASSIFICATION_OFF_LOG =
  'Settings applied; classification is off and mentions wait until Jev or an LLM is configured';
export const PACKS_UNAVAILABLE_LOG =
  'A region pack this workspace uses cannot be loaded; its work is paused';
export const BRIEF_DESTINATION_PAUSED_LOG =
  'Brief destination is paused; will retry';
export const BRIEF_DESTINATION_PAUSED = 'Brief destination is paused';
export const PROVIDER_CLEANUP_FAILED_LOG = 'Provider cleanup did not complete';
export const WEBHOOK_GONE_LOG =
  'Connected webhook is gone; destination needs reconnect';
export const WORKSPACE_PURGE_BLOCKED_LOG =
  'Deleted workspace still has destination state; purge waits';
export const WORKSPACE_PURGE_FAILED_LOG = 'Deleted workspace purge failed';
export const PROJECT_PURGE_BLOCKED_LOG =
  'Deleted project still has destination state; purge waits';
export const PROJECT_PURGE_FAILED_LOG = 'Deleted project purge failed';
export const PURGE_ROUTES_PER_PASS = 20;
