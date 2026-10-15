import {
  MS_PER_SECOND,
  AUTH_RATE_ADDRESS_MAX,
  AUTH_RATE_GLOBAL_MAX,
  AUTH_RATE_IDENTITY_MAX,
  AUTH_RATE_WINDOW_SECONDS,
} from '../constants.ts';
import { accountDigest } from './accountDigest.ts';
import type { AccountsOptions } from '../types.ts';

const RESERVE = `
for i, key in ipairs(KEYS) do
  if tonumber(redis.call('GET', key) or '0') >= tonumber(ARGV[i + 1]) then return 0 end
end
for _, key in ipairs(KEYS) do
  redis.call('INCR', key)
  if redis.call('TTL', key) < 0 then redis.call('EXPIRE', key, ARGV[1]) end
end
return 1
`;
const RELEASE = `
for _, key in ipairs(KEYS) do
  if tonumber(redis.call('GET', key) or '0') > 0 then redis.call('DECR', key) end
end
`;

export function createAccountLimiter({
  redis,
  namespace,
  now,
}: Pick<AccountsOptions, 'redis' | 'namespace' | 'now'>) {
  return {
    async unlock(
      operation: string,
      identity: string | null,
      address: string | null,
    ) {
      const generation = Math.floor(
        now().getTime() / (AUTH_RATE_WINDOW_SECONDS * MS_PER_SECOND),
      );
      const prefix = `${namespace}:${operation}:${String(generation)}`;
      const keys = [`${prefix}:global`];
      if (identity !== null)
        keys.push(`${prefix}:identity:${accountDigest(identity)}`);
      if (address !== null)
        keys.push(`${prefix}:address:${accountDigest(address)}`);
      await redis.del(...keys);
    },
    async reserve(operation: string, identity: string, address: string | null) {
      const generation = Math.floor(
        now().getTime() / (AUTH_RATE_WINDOW_SECONDS * MS_PER_SECOND),
      );
      const prefix = `${namespace}:${operation}:${String(generation)}`;
      const keys = [
        `${prefix}:global`,
        `${prefix}:identity:${accountDigest(identity)}`,
      ];
      const limits = [AUTH_RATE_GLOBAL_MAX, AUTH_RATE_IDENTITY_MAX];
      if (address !== null) {
        keys.push(`${prefix}:address:${accountDigest(address)}`);
        limits.push(AUTH_RATE_ADDRESS_MAX);
      }
      const allowed = await redis.eval(
        RESERVE,
        keys.length,
        ...keys,
        AUTH_RATE_WINDOW_SECONDS,
        ...limits,
      );
      return allowed === 1 ? keys : null;
    },
    async release(keys: string[]) {
      await redis.eval(RELEASE, keys.length, ...keys);
    },
  };
}
