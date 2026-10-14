import { createRedis, loadConfig } from '@openlisten/core';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { requireSession } from '../lib/auth/requireSession.ts';
import { revokeSessions } from '../lib/auth/revokeSessions.ts';
import { sessionVersion } from '../lib/auth/sessionVersion.ts';
import { signSession } from '../lib/auth/signSession.ts';

const SECRET = 'a-test-session-secret-that-is-long-enough';

const { mockCookie, mockRedirect, mockServerRedis, versionKey } = vi.hoisted(
  () => ({
    mockCookie: vi.fn(),
    mockRedirect: vi.fn(),
    mockServerRedis: vi.fn(),
    versionKey: `test:session-version:${String(Date.now())}`,
  }),
);

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve({ get: mockCookie }),
}));
vi.mock('next/navigation', () => ({ redirect: mockRedirect }));
vi.mock('../lib/server/serverRedis.ts', () => ({
  serverRedis: mockServerRedis,
}));
vi.mock('../lib/auth/authSettings.ts', () => ({
  authSettings: () => ({
    success: true,
    data: { ADMIN_PASSWORD: 'a-long-admin-password', SESSION_SECRET: SECRET },
  }),
}));
vi.mock('../lib/constants.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/constants.ts')>()),
  SESSION_VERSION_KEY: versionKey,
}));

const redis = createRedis(loadConfig().REDIS_URL);
mockServerRedis.mockReturnValue(redis);

async function signedIn(): Promise<void> {
  mockCookie.mockReturnValue({
    value: await signSession(SECRET, await sessionVersion()),
  });
}

beforeEach(async () => {
  await redis.del(versionKey);
  mockRedirect.mockReset();
});

afterAll(async () => {
  await redis.del(versionKey);
  await redis.quit();
});

describe('requireSession', () => {
  it('accepts a session signed with the current version', async () => {
    await signedIn();
    await requireSession();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('rejects every earlier session after sign-out', async () => {
    await signedIn();
    await revokeSessions();
    await requireSession();
    expect(mockRedirect).toHaveBeenCalledWith('/login');
  });

  it('accepts a session signed after sign-out', async () => {
    await revokeSessions();
    await signedIn();
    await requireSession();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('rejects a missing cookie', async () => {
    mockCookie.mockReturnValue(undefined);
    await requireSession();
    expect(mockRedirect).toHaveBeenCalledWith('/login');
  });
});
