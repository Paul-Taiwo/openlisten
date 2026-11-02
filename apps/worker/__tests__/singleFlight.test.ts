import { describe, expect, it } from 'vitest';

import { singleFlight } from '../src/sync/singleFlight.ts';

function held() {
  let release: (value: string) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const pass = new Promise<string>((resolve, reject) => {
    release = resolve;
    fail = reject;
  });
  return { pass, release, fail };
}

describe('singleFlight', () => {
  it('runs one pass for overlapping callers, shares its result, and starts a new pass afterwards', async () => {
    const first = held();
    const passes = [first.pass, Promise.resolve('second')];
    let started = 0;
    const tick = singleFlight(() => {
      const pass = passes[started];
      started += 1;
      if (pass === undefined) throw new Error('unexpected pass');
      return pass;
    });
    const boot = tick();
    const queued = tick();
    expect(started).toBe(1);
    first.release('first');
    expect(await Promise.all([boot, queued])).toEqual(['first', 'first']);
    expect(await tick()).toBe('second');
    expect(started).toBe(2);
  });

  it('retries on the next call after a pass fails', async () => {
    const first = held();
    const passes = [first.pass, Promise.resolve('repaired')];
    let started = 0;
    const tick = singleFlight(() => {
      const pass = passes[started];
      started += 1;
      if (pass === undefined) throw new Error('unexpected pass');
      return pass;
    });
    const boot = tick();
    const queued = tick();
    first.fail(new Error('settings read failed'));
    await expect(boot).rejects.toThrow('settings read failed');
    await expect(queued).rejects.toThrow('settings read failed');
    expect(await tick()).toBe('repaired');
    expect(started).toBe(2);
  });
});
