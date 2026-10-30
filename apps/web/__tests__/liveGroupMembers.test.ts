import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { liveGroupMembers } from '../scripts/liveGroupMembers.ts';

const GROUP = 4242;
const LIMIT_MS = 1000;
const PS_OUTPUT = `${String(GROUP)} S\n${String(GROUP)} Z\n7 S\n`;

type Callback = (error: Error | null, stdout: string) => void;

const { mockKill, mockExecFile } = vi.hoisted(() => ({
  mockKill: vi.fn<(signal: NodeJS.Signals) => boolean>(),
  mockExecFile: vi.fn(),
}));
vi.mock('node:child_process', () => ({ execFile: mockExecFile }));

let finish: Callback = () => undefined;
const unhandled = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  mockKill.mockReset();
  mockExecFile.mockReset();
  mockExecFile.mockImplementation(
    (...args: [string, string[], object, Callback]) => {
      [, , , finish] = args;
      return { kill: mockKill };
    },
  );
  unhandled.mockReset();
  process.on('unhandledRejection', unhandled);
});

afterEach(() => {
  process.off('unhandledRejection', unhandled);
  vi.useRealTimers();
});

describe('liveGroupMembers', () => {
  it('counts the group members that are not zombies', async () => {
    const counted = liveGroupMembers(GROUP, LIMIT_MS);
    finish(null, PS_OUTPUT);
    expect(await counted).toBe(1);
    await vi.advanceTimersByTimeAsync(2 * LIMIT_MS);
    expect(mockKill).not.toHaveBeenCalled();
  });

  it('rejects a failed inspection and never kills it later', async () => {
    const counted = liveGroupMembers(GROUP, LIMIT_MS);
    finish(new Error('invented ps failure'), '');
    await expect(counted).rejects.toThrow('Process group inspection failed');
    await vi.advanceTimersByTimeAsync(2 * LIMIT_MS);
    expect(mockKill).not.toHaveBeenCalled();
  });

  it.each([
    { late: 'success', error: null },
    { late: 'error', error: new Error('invented late ps failure') },
  ])(
    'kills a stalled inspection at its limit and ignores a late $late',
    async ({ error }) => {
      const counted = liveGroupMembers(GROUP, LIMIT_MS);
      const outcome = counted.then(
        (value) => value,
        (reason: unknown) => reason,
      );
      await vi.advanceTimersByTimeAsync(LIMIT_MS - 1);
      expect(mockKill).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(mockKill).toHaveBeenCalledTimes(1);
      expect(mockKill).toHaveBeenCalledWith('SIGKILL');
      const settled = await outcome;
      expect(settled).toBeInstanceOf(Error);
      finish(error, PS_OUTPUT);
      await vi.advanceTimersByTimeAsync(LIMIT_MS);
      expect(await outcome).toBe(settled);
      expect(mockKill).toHaveBeenCalledTimes(1);
      expect(unhandled).not.toHaveBeenCalled();
    },
  );
});
