import { randomUUID } from 'node:crypto';

import { createRedis, loadConfig } from '@openlisten/core';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loginAllowed } from '../lib/auth/loginAllowed.ts';
import { recordLoginFailure } from '../lib/auth/recordLoginFailure.ts';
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

async function fail(times: number, address: string | null): Promise<void> {
  for (let attempt = 0; attempt < times; attempt += 1) {
    await recordLoginFailure(address);
  }
}

beforeEach(async () => {
  const keys = await redis.keys(`${testKey}*`);
  if (keys.length > 0) await redis.del(...keys);
});

afterAll(async () => {
  const keys = await redis.keys(`${testKey}*`);
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
});

describe('login limit', () => {
  it('blocks one address after its failures without locking out another', async () => {
    const attacker = '203.0.113.7';
    await fail(LOGIN_MAX_ATTEMPTS, attacker);
    expect(await loginAllowed(attacker)).toBe(false);
    expect(await loginAllowed('198.51.100.4')).toBe(true);
  });

  it('applies only the shared ceiling when the address is unknown', async () => {
    await fail(LOGIN_MAX_ATTEMPTS, null);
    expect(await loginAllowed(null)).toBe(true);
    await fail(LOGIN_GLOBAL_MAX_ATTEMPTS - LOGIN_MAX_ATTEMPTS, null);
    expect(await loginAllowed(null)).toBe(false);
    expect(await loginAllowed(randomUUID())).toBe(false);
  });

  it('expires the counters it creates', async () => {
    await fail(1, '203.0.113.9');
    expect(await redis.ttl(testKey)).toBeGreaterThan(0);
    expect(await redis.ttl(`${testKey}:203.0.113.9`)).toBeGreaterThan(0);
  });
});
