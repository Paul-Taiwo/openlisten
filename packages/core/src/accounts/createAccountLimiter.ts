import {
  MS_PER_SECOND,
  AUTH_RATE_ADDRESS_MAX,
  AUTH_RATE_FRESH_IDENTITY_OPERATIONS,
  AUTH_RATE_GLOBAL_MAX,
  AUTH_RATE_IDENTITY_MAX,
  AUTH_RATE_OPERATIONS,
  AUTH_RATE_WINDOW_SECONDS,
} from '../constants.ts';
import { accountDigest } from './accountDigest.ts';
import { addressBucket } from '../network/addressBucket.ts';
import type { AccountsOptions, AuthRateOperation } from '../types.ts';

const RESERVE = `
local fresh = ARGV[2] == '1' and tonumber(redis.call('GET', KEYS[2]) or '0') == 0
for i, key in ipairs(KEYS) do
  if (i > 1 or not fresh) and tonumber(redis.call('GET', key) or '0') >= tonumber(ARGV[i + 2]) then return 0 end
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
  function prefix(operation: AuthRateOperation) {
    const generation = Math.floor(
      now().getTime() / (AUTH_RATE_WINDOW_SECONDS * MS_PER_SECOND),
    );
    return `${namespace}:${operation}:${String(generation)}`;
  }

  function identityKey(window: string, identity: string) {
    return `${window}:identity:${accountDigest(identity)}`;
  }

  function addressKey(window: string, address: string) {
    return `${window}:address:${accountDigest(addressBucket(address))}`;
  }

  return {
    async unlock(
      operation: AuthRateOperation,
      identity: string | null,
      address: string | null,
    ) {
      const window = prefix(operation);
      const keys = [`${window}:global`];
      if (identity !== null) keys.push(identityKey(window, identity));
      if (address !== null) keys.push(addressKey(window, address));
      await redis.del(...keys);
    },
    async clearIdentity(operation: AuthRateOperation, identity: string) {
      await redis.del(identityKey(prefix(operation), identity));
    },
    async clearGlobal() {
      await redis.del(
        ...AUTH_RATE_OPERATIONS.map(
          (operation) => `${prefix(operation)}:global`,
        ),
      );
    },
    async identityLimited(operation: AuthRateOperation, identity: string) {
      const count = await redis.get(identityKey(prefix(operation), identity));
      return Number(count ?? 0) >= AUTH_RATE_IDENTITY_MAX;
    },
    async reserve(
      operation: AuthRateOperation,
      identity: string,
      address: string | null,
    ) {
      const window = prefix(operation);
      const keys = [`${window}:global`, identityKey(window, identity)];
      const limits = [AUTH_RATE_GLOBAL_MAX, AUTH_RATE_IDENTITY_MAX];
      if (address !== null) {
        keys.push(addressKey(window, address));
        limits.push(AUTH_RATE_ADDRESS_MAX);
      }
      const allowed = await redis.eval(
        RESERVE,
        keys.length,
        ...keys,
        AUTH_RATE_WINDOW_SECONDS,
        AUTH_RATE_FRESH_IDENTITY_OPERATIONS.includes(operation) ? '1' : '0',
        ...limits,
      );
      return allowed === 1 ? keys : null;
    },
    async release(keys: string[]) {
      await redis.eval(RELEASE, keys.length, ...keys);
    },
  };
}
