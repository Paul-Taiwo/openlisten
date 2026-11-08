import { randomUUID } from 'node:crypto';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createAccountLimiter } from '../src/accounts/createAccountLimiter.ts';
import {
  AUTH_RATE_ADDRESS_MAX,
  AUTH_RATE_GLOBAL_MAX,
} from '../src/constants.ts';
import { loadConfig } from '../src/config/loadConfig.ts';
import { createRedis } from '../src/queues/createRedis.ts';

const config = loadConfig();
const redis = createRedis(config.REDIS_URL);
const namespace = `test:account-limits:${randomUUID()}`;
let clock = new Date('2026-10-15T12:00:00Z');
const limiter = createAccountLimiter({
  now: () => clock,
  redis,
  namespace,
});
async function clear() {
  const keys = await redis.keys(`${namespace}:*`);
  if (keys.length > 0) await redis.del(...keys);
}
beforeEach(async () => {
  await clear();
  clock = new Date('2026-10-15T12:00:00Z');
});
afterAll(async () => {
  await clear();
  await redis.quit();
});

describe('account attempt limits', () => {
  it('locally unlocks only the requested account/address and operation in the current window', async () => {
    const own = await limiter.reserve('login', 'own', 'address');
    const other = await limiter.reserve('login', 'other', 'other-address');
    const reset = await limiter.reserve('reset', 'own', 'address');
    if (own === null || other === null || reset === null)
      throw new Error('Missing reservation');
    await limiter.unlock('login', 'own', 'address');
    for (const key of own) expect(await redis.get(key)).toBeNull();
    for (const key of other.slice(1)) expect(await redis.get(key)).toBe('1');
    for (const key of reset) expect(await redis.get(key)).toBe('1');
    expect(await limiter.reserve('login', 'own', 'address')).not.toBeNull();
  });

  it('does not release an expired reservation against a new window', async () => {
    const first = await limiter.reserve('login', 'account', null);
    if (first === null) throw new Error('Reservation missing');
    await redis.del(...first);
    clock = new Date('2026-10-15T12:16:00Z');
    const next = await limiter.reserve('login', 'account', null);
    if (next === null) throw new Error('Reservation missing');
    await limiter.release(first);
    for (const key of next) expect(await redis.get(key)).toBe('1');
  });

  it('atomically limits an account across addresses', async () => {
    const allowed = await Promise.all(
      Array.from({ length: 20 }, (unused, index) =>
        limiter.reserve('login', 'same-account', String(index)),
      ),
    );
    expect(allowed.filter((value) => value !== null)).toHaveLength(10);
    expect(
      await limiter.reserve('login', 'other-account', 'other-address'),
    ).not.toBeNull();
  });
  it('limits an address across accounts without exhausting the global allowance', async () => {
    const allowed = await Promise.all(
      Array.from({ length: 100 }, (unused, index) =>
        limiter.reserve('login', String(index), 'same-address'),
      ),
    );
    expect(allowed.filter((value) => value !== null)).toHaveLength(20);
    expect(
      await limiter.reserve('login', 'another-account', 'another-address'),
    ).not.toBeNull();
  });
  it('holds accounts that already failed to the shared ceiling', async () => {
    const flood = AUTH_RATE_GLOBAL_MAX + 10;
    const first = await Promise.all(
      Array.from({ length: flood }, (unused, index) =>
        limiter.reserve('login', String(index), String(index)),
      ),
    );
    expect(first.filter((value) => value !== null)).toHaveLength(flood);
    const retries = await Promise.all(
      Array.from({ length: 10 }, (unused, index) =>
        limiter.reserve('login', String(index), `retry-${String(index)}`),
      ),
    );
    expect(retries.filter((value) => value !== null)).toHaveLength(0);
    expect(
      await limiter.reserve('login', 'fresh-account', 'fresh-address'),
    ).not.toBeNull();
  });
  it('holds sign-ups for invented emails to the shared ceiling', async () => {
    const flood = AUTH_RATE_GLOBAL_MAX + 10;
    const allowed = await Promise.all(
      Array.from({ length: flood }, (unused, index) =>
        limiter.reserve(
          'signup',
          `invented-${String(index)}@example.test`,
          String(index),
        ),
      ),
    );
    expect(allowed.filter((value) => value !== null)).toHaveLength(
      AUTH_RATE_GLOBAL_MAX,
    );
  });
  it('lets only the first concurrent attempt for a fresh account past a full ceiling', async () => {
    for (let index = 0; index < AUTH_RATE_GLOBAL_MAX; index += 1)
      await limiter.reserve('login', String(index), String(index));
    const allowed = await Promise.all(
      Array.from({ length: 10 }, (unused, index) =>
        limiter.reserve('login', 'target', `target-${String(index)}`),
      ),
    );
    expect(allowed.filter((value) => value !== null)).toHaveLength(1);
  });
  it('groups IPv6 addresses by /64 and keeps IPv4 per address', async () => {
    const sameNetwork = await Promise.all(
      Array.from({ length: 100 }, (unused, index) =>
        limiter.reserve(
          'login',
          `v6-${String(index)}`,
          `2001:db8:1:2:${index.toString(16)}::1`,
        ),
      ),
    );
    expect(sameNetwork.filter((value) => value !== null)).toHaveLength(
      AUTH_RATE_ADDRESS_MAX,
    );
    expect(
      await limiter.reserve('login', 'v6-other', '2001:db8:1:3::1'),
    ).not.toBeNull();
    const ipv4 = await Promise.all(
      Array.from({ length: 2 * AUTH_RATE_ADDRESS_MAX }, (unused, index) =>
        limiter.reserve(
          'login',
          `v4-${String(index)}`,
          `::ffff:198.51.100.${String(index)}`,
        ),
      ),
    );
    expect(ipv4.every((value) => value !== null)).toBe(true);
    expect(
      await limiter.reserve('login', 'v4-mapped', '198.51.100.0'),
    ).not.toBeNull();
  });
  it('returns only a successful attempt and gives every counter a TTL', async () => {
    const first = await limiter.reserve('login', 'account', null);
    if (first === null) throw new Error('Reservation missing');
    await limiter.release(first);
    for (const key of first) {
      expect(await redis.get(key)).toBe('0');
      expect(await redis.ttl(key)).toBeGreaterThan(0);
    }
    expect(await limiter.reserve('reset', 'account', null)).not.toBeNull();
  });
});
