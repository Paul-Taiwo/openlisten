import { createLogger } from '@openlisten/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createResetMailLoop } from '../src/accounts/createResetMailLoop.ts';

const INTERVAL_MS = 30_000;

function deferred() {
  let open = (): void => {
    throw new Error('not ready');
  };
  const promise = new Promise<void>((resolve) => {
    open = () => {
      resolve();
    };
  });
  return {
    promise,
    open: () => {
      open();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('reset mail loop', () => {
  const logger = createLogger({ name: 'test', level: 'silent' });

  it('starts no pass when stopped while idle, and ignores later ticks', async () => {
    const pass = vi.fn(() => Promise.resolve());
    const loop = createResetMailLoop(pass, logger, INTERVAL_MS);
    await loop.stop();
    loop.tick();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);
    expect(pass).not.toHaveBeenCalled();
  });

  it('waits for the running pass on stop without starting another', async () => {
    const running = deferred();
    const pass = vi.fn(() => running.promise);
    const loop = createResetMailLoop(pass, logger, INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(pass).toHaveBeenCalledTimes(1);
    let stopped = false;
    const stopping = loop.stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);
    expect(stopped).toBe(false);
    running.open();
    await stopping;
    expect(pass).toHaveBeenCalledTimes(1);
  });

  it('runs one pass at a time', async () => {
    const running = deferred();
    const pass = vi.fn(() => running.promise);
    const loop = createResetMailLoop(pass, logger, INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);
    expect(pass).toHaveBeenCalledTimes(1);
    running.open();
    await loop.stop();
  });

  it('logs a failed pass without the address, query or message', async () => {
    const lines: string[] = [];
    const failure = Object.assign(new Error('sentinel@example.test failed'), {
      cause: {
        query: 'update account_mail',
        params: ['sentinel@example.test'],
      },
    });
    const loop = createResetMailLoop(
      () => Promise.reject(failure),
      createLogger({
        name: 'test',
        destination: { write: (line: string) => lines.push(line) },
      }),
      INTERVAL_MS,
    );
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    await loop.stop();
    expect(lines).toHaveLength(1);
    for (const secret of ['sentinel@example.test', 'account_mail'])
      expect(lines[0]).not.toContain(secret);
  });
});
