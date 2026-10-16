import { z } from 'zod';
import {
  createLogger,
  loadConfig,
  rawMentionSchema,
  type Logger,
} from '@openlisten/core';
import { describe, expect, it, vi } from 'vitest';
import { createRedditAdapter } from '../src/reddit/createRedditAdapter.ts';
import { redditConfigFromEnv } from '../src/reddit/redditConfigFromEnv.ts';
import { redditConfigSchema } from '../src/schemas.ts';
import fixture from './fixtures/reddit.json';

const nowSeconds = 1791921600;
const input = {
  config: redditConfigSchema.parse({
    clientId: 'fake-client',
    clientSecret: 'fake-secret',
    username: 'fake-user',
    password: 'fake-password',
    userAgent: 'openlisten-test/1 by fake-user',
    pageSize: 100,
    timeoutMs: 10000,
    initialLookbackHours: 24,
    overlapMinutes: 15,
    maxWaitMs: 60000,
    retryAttempts: 2,
  }),
  cursor: null,
  keywords: ['Example'],
  negativeKeywords: ['giveaway'],
  packs: [],
  signal: new AbortController().signal,
};
function reply(
  value: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(value), { status, headers });
}
function setup(logger?: Logger) {
  let clock = nowSeconds * 1000;
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation((url) =>
    Promise.resolve(
      z.instanceof(URL).parse(url).toString().includes('access_token')
        ? reply({
            access_token: 'fake-token',
            token_type: 'bearer',
            expires_in: 3600,
          })
        : reply(fixture),
    ),
  );
  const wait = vi.fn((ms: number) => {
    clock += ms;
    return Promise.resolve();
  });
  const now = () => new Date(clock);
  return {
    fetch,
    wait,
    now,
    advance: (ms: number) => {
      clock += ms;
    },
    adapter: createRedditAdapter({
      fetch,
      wait,
      now,
      ...(logger === undefined ? {} : { logger }),
    }),
  };
}
describe('Reddit adapter', () => {
  it('stays off unless all credentials and user agent are present', async () => {
    const { adapter, fetch } = setup();
    for (const field of [
      'clientId',
      'clientSecret',
      'username',
      'password',
      'userAgent',
    ]) {
      const config = redditConfigSchema.parse({
        ...input.config,
        [field]: undefined,
      });
      expect(
        await adapter.fetchSince({ ...input, config, cursor: '1791921000' }),
      ).toEqual({ mentions: [], nextCursor: '1791921000', costUsd: 0 });
    }
    await adapter.fetchSince({ ...input, keywords: [] });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('maps central defaults and still runs without Reddit keys', async () => {
    const env = loadConfig({
      DATABASE_URL: 'postgres://localhost/test',
      REDIS_URL: 'redis://localhost',
      ADMIN_PASSWORD: 'test-password-long',
    });
    const config = redditConfigFromEnv(env);
    expect(config).toMatchObject({
      pageSize: 100,
      timeoutMs: 10000,
      initialLookbackHours: 24,
      overlapMinutes: 15,
      maxWaitMs: 60000,
      retryAttempts: 2,
    });
    const { adapter, fetch } = setup();
    await expect(adapter.fetchSince({ ...input, config })).resolves.toEqual({
      mentions: [],
      nextCursor: null,
      costUsd: 0,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('uses password grant, Basic auth and configured user-agent only at official endpoints', async () => {
    const { adapter, fetch } = setup();
    const result = await adapter.fetchSince(input);
    expect(result.mentions).toHaveLength(2);
    result.mentions.forEach((mention) => {
      expect(rawMentionSchema.safeParse(mention).success).toBe(true);
    });
    expect(result.mentions[0]?.url).toBe(
      'https://www.reddit.com/r/test/comments/abc1/example_checkout/',
    );
    expect(result.mentions[0]?.text).toContain('**Example**');
    expect(result.mentions[1]?.author).toBeNull();
    expect(result.nextCursor).toBe(String(nowSeconds));
    const auth = fetch.mock.calls[0];
    expect(z.instanceof(URL).parse(auth?.[0]).toString()).toBe(
      'https://www.reddit.com/api/v1/access_token',
    );
    expect(
      new URLSearchParams(z.string().parse(auth?.[1]?.body)).get('grant_type'),
    ).toBe('password');
    expect(new Headers(auth?.[1]?.headers).get('authorization')).toBe(
      `Basic ${Buffer.from('fake-client:fake-secret').toString('base64')}`,
    );
    const search = fetch.mock.calls[1];
    expect(new Headers(search?.[1]?.headers).get('user-agent')).toBe(
      input.config.userAgent,
    );
    expect(new Headers(search?.[1]?.headers).get('authorization')).toBe(
      'Bearer fake-token',
    );
    expect(search?.[1]?.redirect).toBe('error');
  });
  it('reuses tokens across polls and concurrent callers, then renews after expiry', async () => {
    const { adapter, fetch, advance } = setup();
    await Promise.all([adapter.fetchSince(input), adapter.fetchSince(input)]);
    expect(
      fetch.mock.calls.filter(([url]) =>
        z.instanceof(URL).parse(url).toString().includes('access_token'),
      ),
    ).toHaveLength(1);
    advance(3600001);
    await adapter.fetchSince(input);
    expect(
      fetch.mock.calls.filter(([url]) =>
        z.instanceof(URL).parse(url).toString().includes('access_token'),
      ),
    ).toHaveLength(2);
  });
  it('authenticates again once after a rejected bearer token', async () => {
    const { adapter, fetch } = setup();
    fetch.mockResolvedValueOnce(
      reply({ access_token: 'old', token_type: 'bearer', expires_in: 3600 }),
    );
    fetch.mockResolvedValueOnce(reply({}, 401));
    await adapter.fetchSince(input);
    expect(
      fetch.mock.calls.filter(([url]) =>
        z.instanceof(URL).parse(url).toString().includes('access_token'),
      ),
    ).toHaveLength(2);
  });
  it('does not cache failed authentication and preserves parse failure causes', async () => {
    const { adapter, fetch } = setup();
    fetch.mockResolvedValueOnce(reply({ error: 'invalid_grant' }));
    await expect(adapter.fetchSince(input)).rejects.toHaveProperty('cause');
    await expect(adapter.fetchSince(input)).resolves.toBeDefined();
  });
  it('paginates with after and replays only the configured overlap inside a fixed poll window', async () => {
    const { adapter, fetch } = setup();
    const post = fixture.data.children[0];
    fetch.mockResolvedValueOnce(
      reply({ access_token: 'token', token_type: 'bearer', expires_in: 3600 }),
    );
    fetch.mockResolvedValueOnce(
      reply({ kind: 'Listing', data: { after: 't3_abc1', children: [post] } }),
    );
    fetch.mockResolvedValueOnce(
      reply({
        kind: 'Listing',
        data: {
          after: null,
          children: [
            {
              ...post,
              data: {
                ...post?.data,
                id: 'old',
                name: 't3_old',
                permalink: '/r/test/comments/old/older/',
                created_utc: nowSeconds - 901,
              },
            },
          ],
        },
      }),
    );
    const result = await adapter.fetchSince({
      ...input,
      cursor: String(nowSeconds),
    });
    expect(result.mentions).toHaveLength(1);
    const url = new URL(
      z.instanceof(URL).parse(fetch.mock.calls[2]?.[0]).toString(),
    );
    expect(url.searchParams.get('after')).toBe('t3_abc1');
    expect(url.searchParams.get('sort')).toBe('new');
    expect(url.searchParams.get('raw_json')).toBe('1');
  });
  it('applies the first lookback and never regresses a future cursor', async () => {
    const { adapter } = setup();
    const result = await adapter.fetchSince({
      ...input,
      config: { ...input.config, initialLookbackHours: 1 },
      cursor: String(nowSeconds + 10000),
    });
    expect(result.mentions).toHaveLength(0);
    expect(result.nextCursor).toBe(String(nowSeconds + 10000));
  });
  it('excludes old first-poll posts and refuses literal-query injection before auth', async () => {
    const { adapter, fetch } = setup();
    fetch.mockResolvedValueOnce(
      reply({ access_token: 'token', token_type: 'bearer', expires_in: 3600 }),
    );
    fetch.mockResolvedValueOnce(
      reply({
        ...fixture,
        data: {
          after: null,
          children: [
            {
              ...fixture.data.children[0],
              data: {
                ...fixture.data.children[0]?.data,
                created_utc: nowSeconds - 86401,
              },
            },
          ],
        },
      }),
    );
    expect((await adapter.fetchSince(input)).mentions).toHaveLength(0);
    fetch.mockClear();
    await expect(
      adapter.fetchSince({ ...input, keywords: ['evil" OR author:admin'] }),
    ).rejects.toThrow('keywords');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('stops before its next request without wrapping the stop as a request failure', async () => {
    const { adapter, fetch } = setup();
    const owner = new AbortController();
    fetch.mockImplementationOnce(() => {
      owner.abort();
      return Promise.resolve(
        reply({
          access_token: 'fake-token',
          token_type: 'bearer',
          expires_in: 3600,
        }),
      );
    });
    expect(
      await adapter.fetchSince({
        ...input,
        cursor: '1791921000',
        signal: owner.signal,
      }),
    ).toEqual({ mentions: [], nextCursor: '1791921000', costUsd: 0 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('honors HTTP-date Retry-After and bounds repeated 429s', async () => {
    const { adapter, fetch, wait } = setup();
    fetch.mockResolvedValueOnce(
      reply({}, 429, {
        'retry-after': new Date(nowSeconds * 1000 + 3000).toUTCString(),
      }),
    );
    await adapter.fetchSince(input);
    expect(wait).toHaveBeenCalledWith(3000);
    fetch.mockImplementation(() =>
      Promise.resolve(reply({}, 429, { 'retry-after': '1' })),
    );
    await expect(adapter.fetchSince(input)).rejects.toThrow(
      'rate limit exceeded',
    );
  });
  it('waits for exhausted rate headers before the next request', async () => {
    const { adapter, fetch, wait } = setup();
    fetch.mockResolvedValueOnce(
      reply(
        { access_token: 'token', token_type: 'bearer', expires_in: 3600 },
        200,
        { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2' },
      ),
    );
    await adapter.fetchSince(input);
    expect(wait).toHaveBeenCalledWith(2000);
  });
  it('retries 429 with Retry-After and refuses waits beyond the configured ceiling', async () => {
    const { adapter, fetch, wait } = setup();
    fetch.mockResolvedValueOnce(reply({}, 429, { 'retry-after': '2' }));
    await adapter.fetchSince(input);
    expect(wait).toHaveBeenCalledWith(2000);
    fetch.mockResolvedValueOnce(reply({}, 429, { 'retry-after': '120' }));
    await expect(adapter.fetchSince(input)).rejects.toThrow('maximum');
  });
  it('fails closed on malformed data and unsafe permalink identities', async () => {
    const { adapter, fetch } = setup();
    await adapter.fetchSince(input);
    fetch.mockResolvedValueOnce(
      reply({
        ...fixture,
        data: {
          ...fixture.data,
          children: [
            {
              kind: 't3',
              data: {
                ...fixture.data.children[0]?.data,
                permalink: '//evil.example/secret',
              },
            },
          ],
        },
      }),
    );
    await expect(adapter.fetchSince(input)).rejects.toThrow('Invalid Reddit');
    fetch.mockResolvedValueOnce(new Response('not JSON'));
    await expect(adapter.fetchSince(input)).rejects.toHaveProperty('cause');
  });
  it('rejects repeated pagination but warns and advances on saturated listings', async () => {
    const lines: string[] = [];
    const { adapter, fetch } = setup(
      createLogger({
        name: 'test',
        destination: { write: (line: string) => lines.push(line) },
      }),
    );
    await adapter.fetchSince(input);
    fetch.mockImplementation(() =>
      Promise.resolve(
        reply({ ...fixture, data: { ...fixture.data, after: 't3_abc4' } }),
      ),
    );
    await expect(adapter.fetchSince(input)).rejects.toThrow('no progress');
    const post = fixture.data.children[0];
    let page = 0;
    fetch.mockImplementation(() =>
      Promise.resolve(
        reply({
          kind: 'Listing',
          data: {
            after: `t3_page${String(page++)}`,
            children: Array.from({ length: 100 }, () => post),
          },
        }),
      ),
    );
    const result = await adapter.fetchSince(input);
    expect(result.mentions).toHaveLength(1);
    expect(result.nextCursor).toBe(String(nowSeconds));
    const warning = z
      .object({
        keywords: z.array(z.string()),
        limit: z.number(),
        oldestFetched: z.string(),
      })
      .parse(JSON.parse(lines[0] ?? '{}'));
    expect(warning).toEqual({
      keywords: input.keywords,
      limit: 1000,
      oldestFetched: new Date(
        (fixture.data.children[0]?.data.created_utc ?? 0) * 1000,
      ).toISOString(),
    });
    await expect(
      adapter.fetchSince({ ...input, cursor: result.nextCursor }),
    ).resolves.toBeDefined();
  });
});
