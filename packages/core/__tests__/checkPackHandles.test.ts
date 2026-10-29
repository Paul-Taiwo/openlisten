import { beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { BudgetExceededError } from '../src/budget/budgetExceededError.ts';
import { checkPackHandles } from '../src/packs/checkPackHandles.ts';
import { loadPacks } from '../src/packs/loadPacks.ts';
import type { BudgetGuard, RegionPack } from '../src/types.ts';

function closeVia(
  settle: (usd: number, basis: 'reported' | 'conservative') => Promise<unknown>,
  release: () => Promise<unknown>,
) {
  return async (failure: unknown, spentUsd: number) => {
    if (spentUsd === 0) await release();
    else await settle(spentUsd, 'conservative');
  };
}

let ng: RegionPack;
beforeAll(async () => {
  const [pack] = await loadPacks(['ng']);
  if (!pack) throw new Error('Nigeria pack missing');
  ng = pack;
});
function pack(handles: string[]): RegionPack {
  return {
    ...ng,
    watchlists: {
      synthetic: handles.map((handle) => ({
        brand: 'Fictional test brand',
        handle,
      })),
    },
  };
}
function setup() {
  const settle = vi.fn().mockResolvedValue({
    capUsd: 10,
    spentUsd: 0.01,
    warning: false,
    exhausted: false,
  });
  const release = vi.fn().mockResolvedValue(undefined);
  const reserve = vi.fn<BudgetGuard['reserve']>().mockResolvedValue({
    settle,
    release,
    closeAfterFailure: closeVia(settle, release),
  });
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation((url) => {
    const names =
      z.instanceof(URL).parse(url).searchParams.get('usernames')?.split(',') ??
      [];
    return Promise.resolve(
      new Response(
        JSON.stringify({
          data: names.map((username, index) => ({
            id: String(index + 1),
            username,
          })),
        }),
      ),
    );
  });
  return {
    fetch,
    reserve,
    settle,
    release,
    options: {
      bearerToken: 'fake',
      pricePerUserRead: 0.01,
      timeoutMs: 10000,
      budget: { reserve },
      fetch,
    },
  };
}
describe('watchlist handle checks', () => {
  it('deduplicates case-insensitively and bills official batched lookups', async () => {
    const { options, fetch, reserve, settle } = setup();
    const result = await checkPackHandles(
      [pack(['FakeHandle', 'fakehandle', 'otherfake'])],
      options,
    );
    expect(result).toEqual({ checked: 2, costUsd: 0.02 });
    expect(fetch).toHaveBeenCalledTimes(1);
    const url = z.instanceof(URL).parse(fetch.mock.calls[0]?.[0]);
    expect(url.origin + url.pathname).toBe('https://api.x.com/2/users/by');
    expect(reserve).toHaveBeenCalledWith({
      worstCaseUsd: 0.02,
      queryKey: 'packs:check-handles',
      operation: 'x-handle-lookup',
    });
    expect(settle).toHaveBeenCalledWith(0.02, 'reported');
    expect(fetch.mock.calls[0]?.[1]?.redirect).toBe('error');
  });
  it('reserves each batch separately and makes no request after cap refusal', async () => {
    const { options, fetch, reserve } = setup();
    await checkPackHandles(
      [
        pack(
          Array.from({ length: 101 }, (value, index) => `fake${String(index)}`),
        ),
      ],
      options,
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(reserve.mock.calls.map(([request]) => request.worstCaseUsd)).toEqual(
      [1, 0.01],
    );
    reserve.mockRejectedValue(new BudgetExceededError('x', 0));
    fetch.mockClear();
    await expect(
      checkPackHandles([pack(['fake'])], options),
    ).rejects.toBeInstanceOf(BudgetExceededError);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('fails on missing/suspended users while settling readable partial results', async () => {
    const { options, fetch, settle } = setup();
    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [{ id: '1', username: 'present' }],
          errors: [{ title: 'User suspended', value: 'missing' }],
        }),
      ),
    );
    await expect(
      checkPackHandles([pack(['present', 'missing'])], options),
    ).rejects.toThrow('missing');
    expect(settle).toHaveBeenCalledWith(0.01, 'reported');
  });
  it('records worst-case spend for timeout and malformed success bodies, retaining causes', async () => {
    const { options, fetch, settle } = setup();
    fetch.mockRejectedValueOnce(new Error('timeout'));
    await expect(
      checkPackHandles([pack(['fake'])], options),
    ).rejects.toHaveProperty('cause');
    fetch.mockResolvedValueOnce(new Response('not JSON'));
    await expect(checkPackHandles([pack(['fake'])], options)).rejects.toThrow(
      'worst-case',
    );
    expect(settle).toHaveBeenCalledTimes(2);
  });
  it('releases definitive HTTP failures and does nothing for empty watchlists', async () => {
    const { options, fetch, release } = setup();
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ title: 'Unauthorized' }), { status: 401 }),
    );
    await expect(checkPackHandles([pack(['fake'])], options)).rejects.toThrow(
      'HTTP 401',
    );
    expect(release).toHaveBeenCalledTimes(1);
    fetch.mockClear();
    expect(await checkPackHandles([pack([])], options)).toEqual({
      checked: 0,
      costUsd: 0,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
