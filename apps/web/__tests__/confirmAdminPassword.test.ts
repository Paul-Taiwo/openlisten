import { createRedis, loadConfig } from '@openlisten/core';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { confirmAdminPassword } from '../lib/auth/confirmAdminPassword.ts';
import { reserveLoginAttempt } from '../lib/auth/reserveLoginAttempt.ts';
import { LOGIN_GLOBAL_MAX_ATTEMPTS } from '../lib/constants.ts';

const PASSWORD = 'correct horse battery staple';

const { mockServerConfig, mockServerRedis, testKey } = vi.hoisted(() => ({
  mockServerConfig: vi.fn(),
  mockServerRedis: vi.fn(),
  testKey: `test:confirm-attempts:${String(Date.now())}`,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers()),
}));
vi.mock('../lib/server/serverRedis.ts', () => ({
  serverRedis: mockServerRedis,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: mockServerConfig,
}));
vi.mock('../lib/constants.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/constants.ts')>()),
  LOGIN_ATTEMPTS_KEY: testKey,
}));

const config = loadConfig();
const redis = createRedis(config.REDIS_URL);
mockServerRedis.mockReturnValue(redis);
mockServerConfig.mockReturnValue({
  ...config,
  TRUSTED_PROXY: false,
  ADMIN_PASSWORD: PASSWORD,
  SESSION_SECRET: 'x'.repeat(32),
});

async function clear(): Promise<void> {
  const keys = await redis.keys(`${testKey}*`);
  if (keys.length > 0) await redis.del(...keys);
}

beforeEach(clear);

afterAll(async () => {
  await clear();
  await redis.quit();
});

describe('confirmAdminPassword', () => {
  it('accepts the admin password and gives its attempt back', async () => {
    for (let index = 0; index < LOGIN_GLOBAL_MAX_ATTEMPTS + 1; index += 1)
      expect(await confirmAdminPassword(PASSWORD)).toBe(true);
  });

  it('refuses a wrong password and keeps counting it against login', async () => {
    for (let index = 0; index < LOGIN_GLOBAL_MAX_ATTEMPTS; index += 1)
      expect(await confirmAdminPassword('wrong password')).toBe(false);
    expect(await confirmAdminPassword(PASSWORD)).toBe(false);
    expect(await reserveLoginAttempt(null)).toBe(false);
  });
});
