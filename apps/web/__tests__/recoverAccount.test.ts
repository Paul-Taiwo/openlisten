import { createLogger } from '@openlisten/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { recoverAccount } from '../app/recover/recoverAccount.ts';
import { ACCOUNT_INITIAL_STATE, RECOVER_COPY } from '../lib/constants.ts';

const { lines, requestHeaders, mockRecover, mockAccounts } = vi.hoisted(() => ({
  lines: [] as string[],
  requestHeaders: new Headers(),
  mockRecover: vi.fn(),
  mockAccounts: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../lib/server/serverLogger.ts', () => ({
  serverLogger: () =>
    createLogger({
      name: 'test',
      destination: { write: (line: string) => lines.push(line) },
    }),
}));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(requestHeaders),
}));
vi.mock('../lib/server/serverAccounts.ts', () => ({
  serverAccounts: mockAccounts,
}));
vi.mock('../lib/server/serverConfig.ts', () => ({
  serverConfig: () => ({
    APP_URL: 'https://openlisten.test',
    TRUSTED_PROXY: false,
  }),
}));

const CODE = 'invented-recovery-code';

function submit() {
  const form = new FormData();
  form.set('token', CODE);
  form.set('email', 'admin@example.test');
  form.set('password', 'invented-new-password');
  return recoverAccount(ACCOUNT_INITIAL_STATE, form);
}

beforeEach(() => {
  lines.length = 0;
  mockRecover.mockReset();
  mockAccounts.mockReset();
  mockAccounts.mockReturnValue({ recover: mockRecover });
  requestHeaders.set('origin', 'https://openlisten.test');
});

describe('recover super admin access', () => {
  it('passes the form to core and reports success or a refusal', async () => {
    mockRecover.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await submit()).toEqual({ error: null, completed: true });
    expect(await submit()).toEqual({
      error: RECOVER_COPY.failed,
      completed: false,
    });
    expect(mockRecover).toHaveBeenCalledWith({
      token: CODE,
      email: 'admin@example.test',
      password: 'invented-new-password',
      address: null,
    });
  });

  it('refuses a cross-site post before core', async () => {
    requestHeaders.set('origin', 'https://elsewhere.test');
    expect(await submit()).toEqual({
      error: RECOVER_COPY.failed,
      completed: false,
    });
    expect(mockRecover).not.toHaveBeenCalled();
  });

  it('reports an outage and logs it without the code or email', async () => {
    mockRecover.mockRejectedValue(
      new Error(`admin@example.test ${CODE} lookup failed`),
    );
    expect(await submit()).toEqual({
      error: RECOVER_COPY.unavailable,
      completed: false,
    });
    expect(lines).toHaveLength(1);
    for (const secret of [CODE, 'admin@example.test'])
      expect(lines[0]).not.toContain(secret);
  });

  it('reports an outage when the account service cannot start', async () => {
    mockAccounts.mockImplementation(() => {
      throw new Error(`admin@example.test ${CODE} pool failed`);
    });
    expect(await submit()).toEqual({
      error: RECOVER_COPY.unavailable,
      completed: false,
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain(CODE);
  });
});
