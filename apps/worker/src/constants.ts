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
export const TOKENS_PER_MTOK = 1_000_000;
export const PROVIDER_OVERHEAD_TOKENS = 2000;
export const BUDGET_QUERY_KEY = 'classify';
export const JEV_QUERY_KEY = 'jev';
export const SUMMARY_QUERY_KEY = 'summary';
