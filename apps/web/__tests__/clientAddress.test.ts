import { beforeEach, describe, expect, it, vi } from 'vitest';

import { clientAddress } from '../lib/auth/clientAddress.ts';

const { mockHeaders, mockServerConfig } = vi.hoisted(() => ({
  mockHeaders: vi.fn(),
  mockServerConfig: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: mockHeaders }));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: mockServerConfig,
}));

function forwardedFor(value: string | null) {
  mockHeaders.mockResolvedValue(
    new Headers(value === null ? {} : { 'x-forwarded-for': value }),
  );
}

beforeEach(() => {
  mockServerConfig.mockReturnValue({ TRUSTED_PROXY: true });
});

describe('clientAddress', () => {
  it('ignores X-Forwarded-For unless a trusted proxy is configured', async () => {
    mockServerConfig.mockReturnValue({ TRUSTED_PROXY: false });
    forwardedFor('203.0.113.7');
    expect(await clientAddress()).toBeNull();
  });

  it('takes the entry the trusted proxy appended, not one the client sent', async () => {
    forwardedFor('10.0.0.1, 198.51.100.4,  203.0.113.7');
    expect(await clientAddress()).toBe('203.0.113.7');
  });

  it('rejects a value that is not an IP address', async () => {
    forwardedFor('203.0.113.7, not-an-ip');
    expect(await clientAddress()).toBeNull();
  });

  it('returns nothing when the header is missing', async () => {
    forwardedFor(null);
    expect(await clientAddress()).toBeNull();
  });
});
