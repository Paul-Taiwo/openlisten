import { createRedis, loadConfig } from '@openlisten/core';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { releaseLoginAttempt } from '../lib/auth/releaseLoginAttempt.ts';
import { reserveLoginAttempt } from '../lib/auth/reserveLoginAttempt.ts';
import {
  LOGIN_GLOBAL_MAX_ATTEMPTS,
  LOGIN_MAX_ATTEMPTS,
} from '../lib/constants.ts';

const { mockServerRedis, testKey } = vi.hoisted(() => ({
  mockServerRedis: vi.fn(),
  testKey: `test:login-attempts:${String(Date.now())}`,
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/server/serverRedis.ts', () => ({
  serverRedis: mockServerRedis,
}));
vi.mock('../lib/constants.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/constants.ts')>()),
  LOGIN_ATTEMPTS_KEY: testKey,
}));

const redis = createRedis(loadConfig().REDIS_URL);
mockServerRedis.mockReturnValue(redis);

async function attempts(times: number, address: string | null) {
  return Promise.all(
    Array.from({ length: times }, () => reserveLoginAttempt(address)),
  );
}

async function clear(): Promise<void> {
  const keys = await redis.keys(`${testKey}*`);
  if (keys.length > 0) await redis.del(...keys);
}

beforeEach(clear);

afterAll(async () => {
  await clear();
  await redis.quit();
});

describe('login limit', () => {
  it('lets no more than the limit through when attempts arrive at once', async () => {
    const allowed = await attempts(LOGIN_MAX_ATTEMPTS + 5, '203.0.113.7');
    expect(allowed.filter(Boolean)).toHaveLength(LOGIN_MAX_ATTEMPTS);
  });

  it('blocks one address without locking out another', async () => {
    await attempts(LOGIN_MAX_ATTEMPTS, '203.0.113.7');
    expect(await reserveLoginAttempt('203.0.113.7')).toBe(false);
    expect(await reserveLoginAttempt('198.51.100.4')).toBe(true);
  });

  it('does not let a blocked address use up the shared ceiling', async () => {
    await attempts(LOGIN_GLOBAL_MAX_ATTEMPTS + 5, '203.0.113.7');
    expect(await reserveLoginAttempt('198.51.100.4')).toBe(true);
  });

  it('applies only the shared ceiling when the address is unknown', async () => {
    const allowed = await attempts(LOGIN_GLOBAL_MAX_ATTEMPTS + 1, null);
    expect(allowed.filter(Boolean)).toHaveLength(LOGIN_GLOBAL_MAX_ATTEMPTS);
    expect(await reserveLoginAttempt('198.51.100.4')).toBe(false);
  });

  it('does not count an attempt that succeeds', async () => {
    for (let login = 0; login < LOGIN_MAX_ATTEMPTS + 1; login += 1) {
      expect(await reserveLoginAttempt('203.0.113.9')).toBe(true);
      await releaseLoginAttempt('203.0.113.9');
    }
  });

  it('expires the counters it creates', async () => {
    await attempts(1, '203.0.113.9');
    expect(await redis.ttl(testKey)).toBeGreaterThan(0);
    expect(await redis.ttl(`${testKey}:203.0.113.9`)).toBeGreaterThan(0);
  });
});
