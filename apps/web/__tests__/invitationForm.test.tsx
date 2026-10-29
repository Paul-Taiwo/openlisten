// @vitest-environment jsdom
import type { InvitationInspection } from '@openlisten/core';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { InvitationForm } from '../app/invite/InvitationForm.tsx';

const { mockInspect } = vi.hoisted(() => ({
  mockInspect:
    vi.fn<
      (token: string) => Promise<InvitationInspection | { status: 'failed' }>
    >(),
}));

vi.mock('../lib/members/inspectInvitationAction.ts', () => ({
  inspectInvitationAction: mockInspect,
}));
vi.mock('../lib/members/acceptInvitationAction.ts', () => ({
  acceptInvitationAction: vi.fn(),
}));
vi.mock('../app/login/logout.ts', () => ({ logout: vi.fn() }));

const TOKEN = 'invented-invitation-token-for-retry-tests-x';
const rules = {
  passwordMin: 12,
  passwordMax: 128,
  emailMax: 254,
  tokenLength: TOKEN.length,
  sessionDays: 30,
};

afterEach(() => {
  cleanup();
  mockInspect.mockReset();
});

describe('InvitationForm when inspection is busy', () => {
  it('retries once with the same in-memory token after the link fragment is gone', async () => {
    window.history.replaceState(null, '', `/invite#token=${TOKEN}`);
    let finish: (value: InvitationInspection) => void = () => undefined;
    mockInspect.mockResolvedValueOnce({ status: 'busy' }).mockReturnValueOnce(
      new Promise((done) => {
        finish = done;
      }),
    );
    render(<InvitationForm rules={rules} />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(window.location.hash).toBe('');

    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(retry).toHaveProperty('disabled', true);
    expect(mockInspect.mock.calls).toEqual([[TOKEN], [TOKEN]]);

    await act(async () => {
      finish({
        status: 'ready',
        workspaceName: 'Invented workspace',
        email: 'new@example.test',
        role: 'member',
        signedIn: false,
      });
      await Promise.resolve();
    });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
