import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

import { safeErrorDiagnostic } from '@openlisten/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  owned,
  reapOwned,
  PROCESS_TEST_TIMEOUT_MS,
} from '../../../packages/core/__tests__/process/ownedProcess.ts';
import { liveGroupMembers } from '../scripts/liveGroupMembers.ts';
import { superviseGroup } from '../scripts/superviseGroup.ts';

vi.setConfig({ testTimeout: PROCESS_TEST_TIMEOUT_MS });

const LINGER_MS = 400;
const TERM_DELAY_MS = 200;
const NATURAL_EXIT_MS = 300;
const SHORT_MS = 300;
const TEST_MS = 20_000;
const INSPECT_LIMIT_MS = 1000;
const LATE_MS = 1500;
const CHECK_MS = 2000;

afterEach(reapOwned);

function live(group: number) {
  return liveGroupMembers(group, CHECK_MS);
}

function withGrandchild(grandchildBody: string, parentBody: string) {
  return `const held = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(`${grandchildBody}; console.log('ready');`)}], { stdio: ['ignore', 'pipe', 'ignore'] }); held.stdout.once('data', () => { held.unref(); held.stdout.destroy(); ${parentBody}; console.log('ready'); });`;
}

function tree(script: string) {
  let group = 0;
  let markReady: () => void = () => undefined;
  const ready = new Promise<void>((settle) => {
    markReady = settle;
  });
  const start = () => {
    const child = spawn(process.execPath, ['-e', script], {
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (child.pid !== undefined) {
      group = child.pid;
      owned.add(child.pid);
    }
    child.stdout.once('data', () => {
      markReady();
    });
    return child;
  };
  return { start, ready, group: () => group };
}

describe('superviseGroup', () => {
  it(
    'waits for a grandchild that outlives the direct child, then reports its exit code',
    async () => {
      const child = tree(
        withGrandchild(
          `setTimeout(() => {}, ${String(LINGER_MS)})`,
          'setTimeout(() => process.exit(3), 0)',
        ),
      );
      const started = Date.now();
      const status = await superviseGroup({
        start: child.start,
        onError: vi.fn(),
      });
      expect(status).toBe(3);
      expect(await live(child.group())).toBe(0);
      expect(Date.now() - started).toBeGreaterThanOrEqual(LINGER_MS / 2);
    },
    TEST_MS,
  );

  it(
    'forwards SIGTERM to the whole group and waits for its delayed exit',
    async () => {
      const signals = new EventEmitter();
      const child = tree(
        withGrandchild(
          'setInterval(() => {}, 1000)',
          `process.on('SIGTERM', () => setTimeout(() => process.exit(0), ${String(TERM_DELAY_MS)})); setInterval(() => {}, 1000)`,
        ),
      );
      const supervised = superviseGroup({
        start: child.start,
        onError: vi.fn(),
        signals,
      });
      await child.ready;
      signals.emit('SIGTERM');
      signals.emit('SIGTERM');
      expect(await supervised).toBe(0);
      expect(await live(child.group())).toBe(0);
      expect(signals.listenerCount('SIGTERM')).toBe(0);
    },
    TEST_MS,
  );

  it(
    'fails within the shutdown budget when the direct child and grandchild ignore SIGTERM forever',
    async () => {
      const signals = new EventEmitter();
      const child = tree(
        withGrandchild(
          "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)",
          "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)",
        ),
      );
      const supervised = superviseGroup({
        start: child.start,
        onError: vi.fn(),
        signals,
        shutdownMs: SHORT_MS,
        killConfirmMs: SHORT_MS,
      });
      await child.ready;
      signals.emit('SIGTERM');
      signals.emit('SIGTERM');
      expect(await supervised).toBe(1);
      expect(await live(child.group())).toBe(0);
    },
    TEST_MS,
  );

  it.each([
    { outcome: 'failed', status: 1 },
    { outcome: 'gone', status: 0 },
  ] as const)(
    'returns $status when forwarding SIGTERM is $outcome and the group later exits on its own',
    async ({ outcome, status }) => {
      const signals = new EventEmitter();
      const child = tree(
        `console.log('ready'); setTimeout(() => process.exit(0), ${String(NATURAL_EXIT_MS)});`,
      );
      const supervised = superviseGroup({
        start: child.start,
        onError: vi.fn(),
        signals,
        killConfirmMs: SHORT_MS,
        send: (group, signal) => {
          if (signal === 'SIGTERM') return outcome;
          try {
            process.kill(-group, signal);
            return 'sent';
          } catch (error) {
            return safeErrorDiagnostic(error).code === 'ESRCH'
              ? 'gone'
              : 'failed';
          }
        },
      });
      await child.ready;
      signals.emit('SIGTERM');
      expect(await supervised).toBe(status);
      expect(await live(child.group())).toBe(0);
    },
    TEST_MS,
  );

  it('reports an asynchronous spawn failure once and fails', async () => {
    const onError = vi.fn();
    const status = await superviseGroup({
      start: () =>
        spawn('openlisten-no-such-command', [], {
          detached: true,
          stdio: 'ignore',
        }),
      onError,
    });
    expect(status).toBe(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('reports a synchronous start failure once and fails', async () => {
    const onError = vi.fn();
    const status = await superviseGroup({
      start: () => {
        throw new Error('invented start failure');
      },
      onError,
    });
    expect(status).toBe(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it(
    'fails after a bounded kill confirmation when it cannot inspect the group',
    async () => {
      const child = tree(
        withGrandchild(
          'setInterval(() => {}, 1000)',
          'setTimeout(() => process.exit(0), 0)',
        ),
      );
      const started = Date.now();
      const status = await superviseGroup({
        start: child.start,
        onError: vi.fn(),
        killConfirmMs: SHORT_MS,
        inspect: () => {
          throw new Error('invented inspection failure');
        },
      });
      expect(status).toBe(1);
      expect(Date.now() - started).toBeGreaterThanOrEqual(SHORT_MS);
      expect(await live(child.group())).toBe(0);
    },
    TEST_MS,
  );

  it(
    'fails within its deadline when an inspection never settles, and still kills the group',
    async () => {
      const child = tree(
        withGrandchild(
          'setInterval(() => {}, 1000)',
          'setTimeout(() => process.exit(0), 0)',
        ),
      );
      const started = Date.now();
      const status = await superviseGroup({
        start: child.start,
        onError: vi.fn(),
        killConfirmMs: SHORT_MS,
        inspect: () => new Promise<number>(() => undefined),
      });
      expect(status).toBe(1);
      expect(Date.now() - started).toBeLessThan(
        INSPECT_LIMIT_MS + SHORT_MS + CHECK_MS,
      );
      expect(await live(child.group())).toBe(0);
    },
    TEST_MS,
  );

  it.each([
    { late: 'zero', settle: () => Promise.resolve(0) },
    {
      late: 'rejection',
      settle: () => Promise.reject(new Error('invented late failure')),
    },
  ])(
    'never counts a late $late as drained and handles it after finishing',
    async ({ settle }) => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const child = tree(
          withGrandchild(
            'setInterval(() => {}, 1000)',
            'setTimeout(() => process.exit(0), 0)',
          ),
        );
        const status = await superviseGroup({
          start: child.start,
          onError: vi.fn(),
          killConfirmMs: SHORT_MS,
          inspect: () => delay(LATE_MS).then(settle),
        });
        expect(status).toBe(1);
        expect(await live(child.group())).toBe(0);
        await delay(LATE_MS);
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    },
    TEST_MS,
  );
});
