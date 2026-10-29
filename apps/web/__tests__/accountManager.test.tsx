// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountManager } from '../components/admin/AccountManager.tsx';
import { ToastProvider } from '../components/toast/ToastProvider.tsx';
import { ACCOUNTS_COPY, LOGIN_PATH } from '../lib/constants.ts';
import type { AdminAccountDetail, AdminResetResult } from '../lib/types.ts';

const { mockReset, mockRefresh, mockSetSuperAdmin } = vi.hoisted(() => ({
  mockReset:
    vi.fn<(target: unknown, password: unknown) => Promise<AdminResetResult>>(),
  mockRefresh: vi.fn(),
  mockSetSuperAdmin: vi.fn(),
}));

vi.mock('../lib/admin/actions/resetAccountAction.ts', () => ({
  resetAccountAction: mockReset,
}));
vi.mock('../lib/admin/actions/setSuperAdminAction.ts', () => ({
  setSuperAdminAction: mockSetSuperAdmin,
}));
vi.mock('../lib/admin/actions/unlockAccountAction.ts', () => ({
  unlockAccountAction: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

const LINK = 'https://openlisten.example/reset#token=invented-one-time-token';
const SECOND = 'https://openlisten.example/reset#token=invented-second-token';

const account: AdminAccountDetail = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'member@example.test',
  superAdmin: false,
  disabled: false,
  createdAt: new Date('2026-10-01T00:00:00Z'),
  self: false,
  signIn: { status: 'clear', until: new Date('2026-10-29T10:15:00Z') },
  lastMail: null,
  mailer: 'unset',
  demotion: 'ok',
  earlyAccess: true,
};

function wrapper({ children }: { children: ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}

function deferred() {
  let settle = (result: AdminResetResult): void => {
    throw new Error(`not ready for ${result.status}`);
  };
  const promise = new Promise<AdminResetResult>((resolve) => {
    settle = resolve;
  });
  return {
    promise,
    resolve: (result: AdminResetResult) => {
      settle(result);
    },
  };
}

async function createLink() {
  fireEvent.change(screen.getByLabelText(ACCOUNTS_COPY.password), {
    target: { value: 'invented-admin-password' },
  });
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: ACCOUNTS_COPY.createLink }),
    );
    await Promise.resolve();
  });
}

const linkShown = () => screen.queryByDisplayValue(/invented-/) !== null;

beforeEach(() => {
  mockReset.mockReset();
  mockSetSuperAdmin.mockReset();
  mockRefresh.mockReset();
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn(() => Promise.resolve()) },
  });
});

afterEach(() => {
  cleanup();
});

describe('one-time reset link', () => {
  it.each(['pagehide', 'pageshow'])(
    'disappears with the typed password on %s',
    async (event) => {
      mockReset.mockResolvedValue({ status: 'link', link: LINK });
      render(<AccountManager account={account} />, { wrapper });
      await createLink();
      expect(linkShown()).toBe(true);
      expect(document.activeElement?.textContent).toBe(ACCOUNTS_COPY.linkTitle);
      act(() => {
        window.dispatchEvent(new Event(event));
      });
      expect(linkShown()).toBe(false);
      expect(
        screen.getByLabelText<HTMLInputElement>(ACCOUNTS_COPY.password).value,
      ).toBe('');
    },
  );

  it('never shows a link that arrives after the page was hidden', async () => {
    const held = deferred();
    mockReset.mockReturnValue(held.promise);
    render(<AccountManager account={account} />, { wrapper });
    await createLink();
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await act(async () => {
      held.resolve({ status: 'link', link: LINK });
      await held.promise;
    });
    expect(linkShown()).toBe(false);
  });

  it('never shows a link that arrives after the panel closed', async () => {
    const held = deferred();
    mockReset.mockReturnValue(held.promise);
    const view = render(<AccountManager account={account} />, { wrapper });
    await createLink();
    view.unmount();
    await act(async () => {
      held.resolve({ status: 'link', link: LINK });
      await held.promise;
    });
    expect(document.body.textContent).not.toContain('invented-');
  });

  it('hides the link on Done and starts a new link uncopied', async () => {
    mockReset
      .mockResolvedValueOnce({ status: 'link', link: LINK })
      .mockResolvedValueOnce({ status: 'link', link: SECOND });
    render(<AccountManager account={account} />, { wrapper });
    await createLink();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ACCOUNTS_COPY.copy }));
      await Promise.resolve();
    });
    expect(screen.getByRole('status').textContent).toBe(ACCOUNTS_COPY.copied);
    fireEvent.click(screen.getByRole('button', { name: ACCOUNTS_COPY.done }));
    expect(linkShown()).toBe(false);
    await createLink();
    expect(screen.getByDisplayValue(SECOND)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('ignores a copy that finishes after its link was replaced', async () => {
    let finishCopy = (): void => {
      throw new Error('copy not started');
    };
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn(
          () =>
            new Promise<void>((resolve) => {
              finishCopy = resolve;
            }),
        ),
      },
    });
    mockReset
      .mockResolvedValueOnce({ status: 'link', link: LINK })
      .mockResolvedValueOnce({ status: 'link', link: SECOND });
    render(<AccountManager account={account} />, { wrapper });
    await createLink();
    fireEvent.click(screen.getByRole('button', { name: ACCOUNTS_COPY.copy }));
    fireEvent.click(screen.getByRole('button', { name: ACCOUNTS_COPY.done }));
    await createLink();
    await act(async () => {
      finishCopy();
      await Promise.resolve();
    });
    expect(screen.getByDisplayValue(SECOND)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('');
  });
});

describe('super admin access', () => {
  const superAdmin = { ...account, superAdmin: true };

  function typePassword() {
    fireEvent.change(screen.getByLabelText(ACCOUNTS_COPY.password), {
      target: { value: 'invented-admin-password' },
    });
  }

  it('removes access only after the consequence is ticked', async () => {
    mockSetSuperAdmin.mockResolvedValue('ok');
    render(<AccountManager account={superAdmin} />, { wrapper });
    typePassword();
    const remove = screen.getByRole('button', {
      name: ACCOUNTS_COPY.access.revoke,
    });
    expect(remove).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByLabelText(ACCOUNTS_COPY.access.confirmEarly));
    await act(async () => {
      fireEvent.click(remove);
      await Promise.resolve();
    });
    expect(mockSetSuperAdmin).toHaveBeenCalledWith(
      { targetId: account.id, superAdmin: false, acknowledged: true },
      'invented-admin-password',
    );
  });

  it('leaves Admin after removing your own access', async () => {
    mockSetSuperAdmin.mockResolvedValue('ok');
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });
    render(<AccountManager account={{ ...superAdmin, self: true }} />, {
      wrapper,
    });
    typePassword();
    fireEvent.click(
      screen.getByLabelText(ACCOUNTS_COPY.access.confirmSelfEarly),
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: ACCOUNTS_COPY.access.revoke }),
      );
      await Promise.resolve();
    });
    expect(assign).toHaveBeenCalledWith(LOGIN_PATH);
    vi.unstubAllGlobals();
  });

  it('offers no removal for the last super admin or a sole owner', () => {
    render(<AccountManager account={{ ...superAdmin, demotion: 'last' }} />, {
      wrapper,
    });
    expect(screen.getByText(ACCOUNTS_COPY.access.last)).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: ACCOUNTS_COPY.access.revoke }),
    ).toBeNull();
    cleanup();
    render(
      <AccountManager account={{ ...superAdmin, demotion: 'sole-owner' }} />,
      { wrapper },
    );
    expect(screen.getByText(ACCOUNTS_COPY.access.soleOwner)).toBeTruthy();
  });

  it('moves focus to the password after a wrong one', async () => {
    mockSetSuperAdmin.mockResolvedValue('password');
    render(<AccountManager account={account} />, { wrapper });
    typePassword();
    const grant = screen.getByRole('button', {
      name: ACCOUNTS_COPY.access.grant,
    });
    grant.focus();
    await act(async () => {
      fireEvent.click(grant);
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(
      screen.getByLabelText(ACCOUNTS_COPY.password),
    );
  });
});
