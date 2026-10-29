import { randomUUID } from 'node:crypto';

import { z } from 'zod';
import {
  createRedis,
  loadBootstrapConfig,
  loadConfig,
  loadPacks,
  BudgetExceededError,
  rawMentionSchema,
  type BudgetGuard,
} from '@openlisten/core';
import { testEnv } from '@openlisten/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { buildXQuery } from '../src/x/buildXQuery.ts';
import { createXAdapter } from '../src/x/createXAdapter.ts';
import { xPreviewKey } from '../src/x/xPreviewKey.ts';
import { xConfigSchema } from '../src/schemas.ts';
import type { XPreviewCache } from '../src/types.ts';
import { xConfigFromEnv } from '../src/x/xConfigFromEnv.ts';
import { xPollIntervalMinutes } from '../src/x/xPollIntervalMinutes.ts';
import fixture from './fixtures/x.json';

function closeVia(
  settle: (usd: number, basis: 'reported' | 'conservative') => Promise<unknown>,
  release: () => Promise<unknown>,
) {
  return async (failure: unknown, spentUsd: number) => {
    if (spentUsd === 0) await release();
    else await settle(spentUsd, 'conservative');
  };
}

const clock = () => new Date('2026-10-14T12:00:00Z');

function setup() {
  const settle = vi.fn().mockResolvedValue({
    capUsd: 1,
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
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify(fixture))),
    );
  const input = {
    config: xConfigSchema.parse(
      xConfigFromEnv(
        loadConfig({
          DATABASE_URL: 'postgres://localhost/test',
          REDIS_URL: 'redis://localhost',
          ADMIN_PASSWORD: 'test-password-long',
          X_BEARER_TOKEN: 'fake',
        }),
        { projectId: 'project' },
      ),
    ),
    cursor: null,
    keywords: ['Example', '@sample'],
    negativeKeywords: ['giveaway'],
    packs: [],
    signal: new AbortController().signal,
    budget: { reserve },
  };
  return { input, fetch, reserve, settle, release };
}
function memoryCache() {
  const values = new Map<string, string>();
  const set = vi.fn(
    (key: string, value: string, mode: 'EX', ttl: number, condition?: 'NX') => {
      if (condition && values.has(key)) return Promise.resolve(null);
      values.set(key, value);
      return Promise.resolve('OK');
    },
  );
  const cache: XPreviewCache = {
    get: (key) => Promise.resolve(values.get(key) ?? null),
    set,
    eval: (script, count, key, owner) => {
      if (values.get(key) === owner) values.delete(key);
      return Promise.resolve(1);
    },
  };
  return { cache, set };
}
describe('X adapter', () => {
  it('builds literal OR queries with own-author/negative exclusions and pack language override', async () => {
    const { input } = setup();
    const config = { ...input.config, ownHandle: 'owner', languages: ['en'] };
    expect(buildXQuery({ ...input, config })).toBe(
      '("Example" OR @sample) -is:retweet -from:owner -"giveaway" (lang:en)',
    );
    expect(
      buildXQuery({
        ...input,
        config,
        packs: await loadPacks(['ng']),
      }),
    ).not.toContain('lang:');
    expect(() =>
      buildXQuery({ ...input, keywords: ['evil" OR is:retweet'] }),
    ).toThrow();
    expect(() => buildXQuery({ ...input, keywords: [] })).toThrow();
  });
  it('uses official search, author expansions and bigint-safe newest cursor', async () => {
    const { input, fetch, reserve, settle } = setup();
    const result = await createXAdapter({ fetch, now: clock }).fetchSince({
      ...input,
      cursor: '2000000000000000000',
    });
    expect(result.nextCursor).toBe('2000000000000000002');
    expect(result.costUsd).toBe(0.01);
    result.mentions.forEach((mention) => {
      expect(rawMentionSchema.safeParse(mention).success).toBe(true);
    });
    expect(result.mentions[0]?.author).toBe('sample_user');
    expect(result.mentions[1]?.author).toBeNull();
    const url = new URL(z.string().parse(fetch.mock.calls[0]?.[0]));
    expect(url.origin).toBe('https://api.x.com');
    expect(url.pathname).toBe('/2/tweets/search/recent');
    expect(url.searchParams.get('expansions')).toBe('author_id');
    expect(url.searchParams.get('since_id')).toBe('2000000000000000000');
    expect(reserve).toHaveBeenCalledWith({
      worstCaseUsd: 0.5,
      queryKey: url.searchParams.get('query'),
      operation: 'x-recent-search',
    });
    expect(settle).toHaveBeenCalledWith(0.01, 'reported');
  });
  it('drains pages keeping the original since_id and newest id', async () => {
    const { input, fetch } = setup();
    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ...fixture,
          meta: { ...fixture.meta, next_token: 'opaque' },
        }),
      ),
    );
    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [{ ...fixture.data[0], id: '2000000000000000001' }],
          meta: { result_count: 1 },
        }),
      ),
    );
    const result = await createXAdapter({ fetch, now: clock }).fetchSince({
      ...input,
      cursor: '1999999999999999999',
    });
    expect(result.nextCursor).toBe('2000000000000000002');
    expect(result.mentions).toHaveLength(2);
    const url = new URL(z.string().parse(fetch.mock.calls[1]?.[0]));
    expect(url.searchParams.get('since_id')).toBe('1999999999999999999');
    expect(url.searchParams.get('next_token')).toBe('opaque');
  });
  it('makes no paid request once ownership is lost before the first page', async () => {
    const { input, fetch, reserve } = setup();
    const owner = new AbortController();
    owner.abort();
    const cursor = '1999999999999999999';
    expect(
      await createXAdapter({ fetch, now: clock }).fetchSince({
        ...input,
        cursor,
        signal: owner.signal,
      }),
    ).toEqual({ mentions: [], nextCursor: cursor, costUsd: 0 });
    expect(reserve).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('stops after a paid page once ownership is lost, and resumes the gap without skipping or repaying a page', async () => {
    const { input, fetch, reserve, settle } = setup();
    const owner = new AbortController();
    fetch.mockImplementationOnce(() => {
      owner.abort();
      return Promise.resolve(
        new Response(
          JSON.stringify({
            ...fixture,
            meta: { ...fixture.meta, next_token: 'opaque' },
          }),
        ),
      );
    });
    const adapter = createXAdapter({ fetch, now: clock });
    const stopped = await adapter.fetchSince({
      ...input,
      cursor: '1999999999999999999',
      signal: owner.signal,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(stopped.mentions).toHaveLength(2);
    expect(stopped.costUsd).toBeGreaterThan(0);
    const gap = z
      .object({
        sinceId: z.string(),
        untilId: z.string(),
        newestId: z.string(),
      })
      .parse(JSON.parse(stopped.nextCursor ?? ''));
    expect(gap).toMatchObject({
      sinceId: '1999999999999999999',
      newestId: '2000000000000000002',
      untilId: '2000000000000000001',
    });

    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [{ ...fixture.data[0], id: '2000000000000000000' }],
          meta: { result_count: 1 },
        }),
      ),
    );
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [], meta: { result_count: 0 } })),
    );
    const resumed = await adapter.fetchSince({
      ...input,
      cursor: stopped.nextCursor,
    });
    const gapPage = new URL(z.string().parse(fetch.mock.calls[1]?.[0]));
    expect(gapPage.searchParams.get('since_id')).toBe('1999999999999999999');
    expect(gapPage.searchParams.get('until_id')).toBe('2000000000000000001');
    expect(gapPage.searchParams.get('next_token')).toBeNull();
    const fresh = new URL(z.string().parse(fetch.mock.calls[2]?.[0]));
    expect(fresh.searchParams.get('since_id')).toBe('2000000000000000002');
    expect(resumed.mentions.map((mention) => mention.externalId)).toEqual([
      '2000000000000000000',
    ]);
    expect(resumed.nextCursor).toBe('2000000000000000002');
  });
  it('sends no paid page when ownership is lost while its budget is being reserved', async () => {
    const { input, fetch, reserve, release, settle } = setup();
    const owner = new AbortController();
    reserve.mockImplementationOnce(() => {
      owner.abort();
      return Promise.resolve({
        settle,
        release,
        closeAfterFailure: closeVia(settle, release),
      });
    });
    const cursor = '1999999999999999999';
    expect(
      await createXAdapter({ fetch, now: clock }).fetchSince({
        ...input,
        cursor,
        signal: owner.signal,
      }),
    ).toEqual({ mentions: [], nextCursor: cursor, costUsd: 0 });
    expect(fetch).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
    expect(settle).not.toHaveBeenCalled();
  });
  it('does not make a paid call without a guard or after cap refusal', async () => {
    const { input, fetch, reserve } = setup();
    const adapter = createXAdapter({ fetch, now: clock });
    const { budget, ...unguarded } = input;
    expect(budget.reserve).toBe(reserve);
    await expect(adapter.fetchSince(unguarded)).rejects.toThrow('BudgetGuard');
    reserve.mockRejectedValue(new BudgetExceededError('x', 0.49));
    await expect(adapter.fetchSince(input)).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    expect(fetch).not.toHaveBeenCalled();
  });
  it('settles ambiguous network/parse failures at worst case and releases definite errors', async () => {
    const { input, fetch, settle, release } = setup();
    const adapter = createXAdapter({ fetch, now: clock });
    fetch.mockRejectedValueOnce(new Error('secret token'));
    await expect(adapter.fetchSince(input)).rejects.toThrow('worst-case');
    fetch.mockResolvedValueOnce(new Response('not JSON'));
    await expect(adapter.fetchSince(input)).rejects.toThrow('worst-case');
    expect(settle).toHaveBeenCalledTimes(2);
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ title: 'Unauthorized' }), { status: 401 }),
    );
    await expect(adapter.fetchSince(input)).rejects.toThrow('HTTP 401');
    expect(release).toHaveBeenCalledTimes(1);
  });
  it.each(['budget', 'http'])(
    'keeps paid pages after a later %s failure, resumes the gap then polls new posts',
    async (failure) => {
      const { input, fetch, reserve, settle, release } = setup();
      fetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...fixture,
            meta: { ...fixture.meta, next_token: 'next' },
          }),
        ),
      );
      if (failure === 'budget')
        reserve
          .mockResolvedValueOnce({
            settle,
            release,
            closeAfterFailure: closeVia(settle, release),
          })
          .mockRejectedValueOnce(new BudgetExceededError('x', 0.5));
      else
        fetch.mockResolvedValueOnce(
          new Response(JSON.stringify({ title: 'Unavailable' }), {
            status: 503,
          }),
        );
      const adapter = createXAdapter({ fetch, now: clock });
      const first = await adapter.fetchSince({
        ...input,
        cursor: '1999999999999999999',
      });
      expect(first.mentions).toHaveLength(2);
      expect(first.costUsd).toBe(0.01);
      expect(JSON.parse(first.nextCursor ?? '')).toEqual({
        sinceId: '1999999999999999999',
        newestId: '2000000000000000002',
        untilId: '2000000000000000001',
        startTime: null,
      });
      fetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ ...fixture.data[0], id: '2000000000000000000' }],
            meta: { result_count: 1 },
          }),
        ),
      );
      fetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ ...fixture.data[0], id: '2000000000000000003' }],
            meta: { result_count: 1 },
          }),
        ),
      );
      const callsBefore = fetch.mock.calls.length;
      const resumed = await adapter.fetchSince({
        ...input,
        cursor: first.nextCursor,
      });
      const gapUrl = new URL(
        z.string().parse(fetch.mock.calls[callsBefore]?.[0]),
      );
      expect(gapUrl.searchParams.get('since_id')).toBe('1999999999999999999');
      expect(gapUrl.searchParams.get('until_id')).toBe('2000000000000000001');
      const freshUrl = new URL(
        z.string().parse(fetch.mock.calls[callsBefore + 1]?.[0]),
      );
      expect(freshUrl.searchParams.get('since_id')).toBe('2000000000000000002');
      expect(freshUrl.searchParams.has('until_id')).toBe(false);
      expect(resumed.mentions.map((mention) => mention.externalId)).toEqual([
        '2000000000000000000',
        '2000000000000000003',
      ]);
      expect(resumed.nextCursor).toBe('2000000000000000003');
    },
  );
  it('keeps a completed gap when the subsequent fresh poll is refused', async () => {
    const { input, fetch, reserve, settle, release } = setup();
    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [{ ...fixture.data[0], id: '2000000000000000000' }],
          meta: { result_count: 1 },
        }),
      ),
    );
    reserve
      .mockResolvedValueOnce({
        settle,
        release,
        closeAfterFailure: closeVia(settle, release),
      })
      .mockRejectedValueOnce(new BudgetExceededError('x', 1));
    const result = await createXAdapter({ fetch, now: clock }).fetchSince({
      ...input,
      cursor: JSON.stringify({
        sinceId: '1999999999999999999',
        newestId: '2000000000000000002',
        untilId: '2000000000000000001',
        startTime: null,
      }),
    });
    expect(result.mentions).toHaveLength(1);
    expect(result.nextCursor).toBe('2000000000000000002');
  });
  it('retains paid pages and accounts worst-case cost for a later ambiguous failure', async () => {
    const { input, fetch } = setup();
    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ...fixture,
          meta: { ...fixture.meta, next_token: 'next' },
        }),
      ),
    );
    fetch.mockRejectedValueOnce(new Error('timeout'));
    const result = await createXAdapter({ fetch, now: clock }).fetchSince(
      input,
    );
    expect(result.mentions).toHaveLength(2);
    expect(result.costUsd).toBeCloseTo(0.51);
    expect(JSON.parse(result.nextCursor ?? '')).toHaveProperty(
      'untilId',
      '2000000000000000001',
    );
  });
  it('caches paid previews with TTL, shares concurrent previews and projects the calendar month', async () => {
    const { input, fetch, reserve } = setup();
    const { cache, set } = memoryCache();
    const adapter = createXAdapter({
      fetch,
      cache,
      now: () => new Date('2026-10-13T12:00:00Z'),
    });
    const [first, concurrent] = await Promise.all([
      adapter.preview(input),
      adapter.preview(input),
    ]);
    expect(first).toEqual(concurrent);
    expect(first.estimatedMonthlyCostUsd).toBeCloseTo(7.44);
    expect(first.lowerBound).toBe(false);
    expect(await adapter.preview(input)).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(reserve).toHaveBeenCalledWith(
      expect.objectContaining({ worstCaseUsd: 0.05 }),
    );
    expect(set.mock.calls.at(-1)?.slice(2, 4)).toEqual(['EX', 900]);
  });
  it('keeps the original sample time on a cache hit and treats an old cached value as a miss', async () => {
    const { input, fetch } = setup();
    const { cache } = memoryCache();
    await cache.set(
      xPreviewKey(input),
      JSON.stringify({
        sampledPosts: 1,
        sampleCostUsd: 0,
        estimatedMonthlyCostUsd: 0,
        lowerBound: false,
      }),
      'EX',
      900,
    );
    const first = await createXAdapter({
      fetch,
      cache,
      now: () => new Date('2026-10-13T12:00:00Z'),
    }).preview(input);
    expect(first.sampledAt).toBe('2026-10-13T12:00:00.000Z');
    const later = await createXAdapter({
      fetch,
      cache,
      now: () => new Date('2026-10-13T12:10:00Z'),
    }).preview(input);
    expect(later.sampledAt).toBe('2026-10-13T12:00:00.000Z');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('isolates cached previews by project and marks truncated samples as lower bounds', async () => {
    const { input, fetch } = setup();
    const { cache } = memoryCache();
    fetch.mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            ...fixture,
            meta: { ...fixture.meta, next_token: 'more' },
          }),
        ),
      ),
    );
    const adapter = createXAdapter({ fetch, cache, now: clock });
    expect((await adapter.preview(input)).lowerBound).toBe(true);
    await adapter.preview({
      ...input,
      config: { ...input.config, projectId: 'other' },
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('uses a Redis lock across adapter instances and releases it after failure', async () => {
    const { input, fetch } = setup();
    const { cache } = memoryCache();
    let resolveResponse: (response: Response) => void = () => {
      throw new Error('Not started');
    };
    fetch.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveResponse = resolve;
        }),
    );
    const first = createXAdapter({ fetch, cache, now: clock }).preview(input);
    await vi.waitFor(() => {
      expect(fetch).toHaveBeenCalledTimes(1);
    });
    await expect(
      createXAdapter({ fetch, cache, now: clock }).preview(input),
    ).rejects.toThrow('already running');
    resolveResponse(new Response('malformed'));
    await expect(first).rejects.toThrow('worst-case');
    await expect(
      createXAdapter({ fetch, cache, now: clock }).preview(input),
    ).resolves.toBeDefined();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("keeps each project's preview lock and result in its own Redis key, even with the same token and keywords", async () => {
    const redis = createRedis(loadBootstrapConfig(testEnv()).REDIS_URL);
    const { input, fetch } = setup();
    const [alpha, bravo] = [randomUUID(), randomUUID()].map((projectId) => ({
      ...input,
      config: { ...input.config, projectId },
    }));
    if (alpha === undefined || bravo === undefined) throw new Error('setup');
    const owned = [alpha, bravo].flatMap((side) => [
      xPreviewKey(side),
      `${xPreviewKey(side)}:lock`,
    ]);
    const answers: ((response: Response) => void)[] = [];
    const started: Promise<unknown>[] = [];
    const preview = (side: typeof alpha) => {
      const pending = createXAdapter({
        fetch,
        cache: redis,
        now: clock,
      }).preview(side);
      started.push(pending.catch(() => undefined));
      return pending;
    };
    fetch.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          answers.push(resolve);
        }),
    );
    try {
      const first = preview(alpha);
      await vi.waitFor(() => {
        expect(fetch).toHaveBeenCalledTimes(1);
      });
      const second = preview(bravo);
      await vi.waitFor(() => {
        expect(fetch).toHaveBeenCalledTimes(2);
      });
      const bravoLock = await redis.get(`${xPreviewKey(bravo)}:lock`);
      expect(bravoLock).not.toBeNull();
      answers[0]?.(new Response('malformed'));
      await expect(first).rejects.toThrow('worst-case');
      expect(await redis.get(`${xPreviewKey(alpha)}:lock`)).toBeNull();
      expect(await redis.get(`${xPreviewKey(bravo)}:lock`)).toBe(bravoLock);
      answers[1]?.(new Response(JSON.stringify(fixture)));
      const result = await second;
      expect(await redis.get(xPreviewKey(alpha))).toBeNull();
      expect(
        JSON.parse((await redis.get(xPreviewKey(bravo))) ?? 'null'),
      ).toEqual(result);
      fetch.mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify(fixture))),
      );
      await preview(alpha);
      expect(fetch).toHaveBeenCalledTimes(3);
    } finally {
      fetch.mockImplementation(() =>
        Promise.reject(new Error('invented cleanup refusal')),
      );
      for (const answer of answers) answer(new Response('malformed'));
      await Promise.all(started);
      await redis.del(...owned);
      await redis.quit();
    }
  });
  it('accepts partial expansion errors, settles actual posts and preserves missing authors', async () => {
    const { input, fetch, settle } = setup();
    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ...fixture,
          includes: { users: [] },
          errors: [{ detail: 'Author unavailable' }],
        }),
      ),
    );
    const result = await createXAdapter({ fetch, now: clock }).fetchSince(
      input,
    );
    expect(result.mentions).toHaveLength(2);
    expect(result.mentions.every((mention) => mention.author === null)).toBe(
      true,
    );
    expect(settle).toHaveBeenCalledWith(0.01, 'reported');
  });
  it('bounds first polls and retains the same start time when resuming', async () => {
    const { input, fetch, reserve, settle, release } = setup();
    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ...fixture,
          meta: { ...fixture.meta, next_token: 'next' },
        }),
      ),
    );
    reserve
      .mockResolvedValueOnce({
        settle,
        release,
        closeAfterFailure: closeVia(settle, release),
      })
      .mockRejectedValueOnce(new BudgetExceededError('x', 1));
    const date = new Date('2026-10-13T12:00:00Z');
    const adapter = createXAdapter({ fetch, now: () => date });
    const first = await adapter.fetchSince(input);
    const startTime = new Date(date.getTime() - 24 * 3600000).toISOString();
    const firstUrl = new URL(z.string().parse(fetch.mock.calls[0]?.[0]));
    expect(firstUrl.searchParams.get('start_time')).toBe(startTime);
    expect(firstUrl.searchParams.has('since_id')).toBe(false);
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ meta: { result_count: 0 } })),
    );
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ meta: { result_count: 0 } })),
    );
    await adapter.fetchSince({ ...input, cursor: first.nextCursor });
    const gapUrl = new URL(z.string().parse(fetch.mock.calls[1]?.[0]));
    expect(gapUrl.searchParams.get('start_time')).toBe(startTime);
  });
  it('names the 512-character limit and preserves request error causes', async () => {
    const { input, fetch } = setup();
    expect(() =>
      buildXQuery({ ...input, keywords: ['a'.repeat(513)] }),
    ).toThrow('512-character');
    const cause = new Error('connection reset');
    fetch.mockRejectedValueOnce(cause);
    await expect(
      createXAdapter({ fetch, now: clock }).fetchSince(input),
    ).rejects.toHaveProperty('cause', cause);
  });
  it('maps central settings and disables X without a credential', () => {
    const env = loadConfig({
      DATABASE_URL: 'postgres://localhost/test',
      REDIS_URL: 'redis://localhost',
      ADMIN_PASSWORD: 'test-password-long',
    });
    expect(xConfigFromEnv(env, { projectId: 'project' })).toBeNull();
    expect(
      xConfigFromEnv(
        {
          ...env,
          X_BEARER_TOKEN: 'fake',
          X_MAX_RESULTS: 25,
          X_QUERY_LANGUAGES: ['fr'],
        },
        { projectId: 'project', pollIntervalMinutes: 120 },
      ),
    ).toMatchObject({
      maxResults: 25,
      languages: ['fr'],
      pollIntervalMinutes: 120,
    });
  });
  it('keeps maximum preview windows inside seven days', async () => {
    const { input, fetch } = setup();
    const { cache } = memoryCache();
    const date = new Date('2026-10-13T12:00:00Z');
    await createXAdapter({ fetch, cache, now: () => date }).preview({
      ...input,
      config: { ...input.config, previewSampleMinutes: 10080 },
    });
    const url = new URL(z.string().parse(fetch.mock.calls[0]?.[0]));
    expect(
      Date.parse(url.searchParams.get('start_time') ?? ''),
    ).toBeGreaterThan(date.getTime() - 7 * 24 * 60 * 60000);
    expect(Date.parse(url.searchParams.get('end_time') ?? '')).toBeLessThan(
      date.getTime(),
    );
  });
  it('exposes bounded per-query and surge intervals', () => {
    const { input } = setup();
    expect(xPollIntervalMinutes(input.config)).toBe(30);
    expect(xPollIntervalMinutes({ ...input.config, surgeMode: true })).toBe(5);
    expect(
      xConfigSchema.safeParse({ ...input.config, pollIntervalMinutes: 4 })
        .success,
    ).toBe(false);
  });
});
