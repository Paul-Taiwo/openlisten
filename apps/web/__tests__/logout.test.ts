import { beforeEach, describe, expect, it, vi } from 'vitest';

import { logout } from '../app/login/logout.ts';

const { mockDeleteCookie, mockRedirect, mockRevokeSessions, mockSignedIn } =
  vi.hoisted(() => ({
    mockDeleteCookie: vi.fn(),
    mockRedirect: vi.fn(),
    mockRevokeSessions: vi.fn(),
    mockSignedIn: vi.fn(),
  }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve({ delete: mockDeleteCookie }),
}));
vi.mock('next/navigation', () => ({ redirect: mockRedirect }));
vi.mock('../lib/auth/revokeSessions.ts', () => ({
  revokeSessions: mockRevokeSessions,
}));
vi.mock('../lib/auth/signedIn.ts', () => ({ signedIn: mockSignedIn }));

beforeEach(() => {
  mockRevokeSessions.mockReset();
  mockDeleteCookie.mockReset();
});

describe('logout', () => {
  it('ends every session for a signed-in admin', async () => {
    mockSignedIn.mockResolvedValue(true);
    await logout();
    expect(mockRevokeSessions).toHaveBeenCalledOnce();
    expect(mockDeleteCookie).toHaveBeenCalled();
  });

  it('cannot be used by an anonymous caller to sign the admin out', async () => {
    mockSignedIn.mockResolvedValue(false);
    await logout();
    expect(mockRevokeSessions).not.toHaveBeenCalled();
    expect(mockDeleteCookie).toHaveBeenCalled();
  });
});
