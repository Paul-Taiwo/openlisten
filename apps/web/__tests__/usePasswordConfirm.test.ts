// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { usePasswordConfirm } from '../hooks/auth/usePasswordConfirm.ts';
import type { PasswordAttempt } from '../lib/types.ts';

function request(attempt: PasswordAttempt, askFirst = false) {
  return { askFirst, reason: 'Invented reason.', action: 'Save', attempt };
}

describe('usePasswordConfirm', () => {
  it('never asks when the change needs no password', async () => {
    const attempt = vi.fn<PasswordAttempt>(() => Promise.resolve('done'));
    const { result } = renderHook(() => usePasswordConfirm());
    await act(() => result.current.run(request(attempt)));
    expect(attempt).toHaveBeenCalledWith(null);
    expect(result.current.dialog.open).toBe(false);
  });

  it('asks after the server wants a password, then retries with it', async () => {
    const attempt = vi
      .fn<PasswordAttempt>()
      .mockResolvedValueOnce('password')
      .mockResolvedValueOnce('done');
    const { result } = renderHook(() => usePasswordConfirm());
    await act(() => result.current.run(request(attempt)));
    expect(result.current.dialog.open).toBe(true);
    expect(result.current.dialog.wrong).toBe(false);
    act(() => {
      result.current.dialog.setPassword('invented-password');
    });
    await act(async () => {
      result.current.dialog.submit();
      await Promise.resolve();
    });
    expect(attempt).toHaveBeenLastCalledWith('invented-password');
    expect(result.current.dialog.open).toBe(false);
    expect(result.current.dialog.password).toBe('');
  });

  it('asks first without trying, and keeps the dialog open on a wrong password', async () => {
    const attempt = vi.fn<PasswordAttempt>(() => Promise.resolve('password'));
    const { result } = renderHook(() => usePasswordConfirm());
    await act(() => result.current.run(request(attempt, true)));
    expect(attempt).not.toHaveBeenCalled();
    act(() => {
      result.current.dialog.setPassword('invented-wrong');
    });
    await act(async () => {
      result.current.dialog.submit();
      await Promise.resolve();
    });
    expect(result.current.dialog.open).toBe(true);
    expect(result.current.dialog.wrong).toBe(true);
  });
});
