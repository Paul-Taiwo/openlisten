import { rawMentionSchema } from '@openlisten/core';
import { describe, expect, it, vi } from 'vitest';

import { createBlueskyAdapter } from '../src/bluesky/createBlueskyAdapter.ts';
import { blueskyConfigSchema } from '../src/schemas.ts';
import session from './fixtures/bluesky-session.json';
import posts from './fixtures/bluesky-posts.json';

const clock = () => new Date('2026-10-13T12:00:00Z');
const input = {
  config: blueskyConfigSchema.parse({
    handle: 'viewer.example.test',
    appPassword: 'fixture-password',
    serviceUrl: 'https://bsky.social',
    pageSize: 100,
    timeoutMs: 10_000,
    initialLookbackHours: 24,
    overlapMinutes: 15,
  }),
  cursor: null,
  keywords: ['Example'],
  negativeKeywords: [],
  packs: [],
  signal: new AbortController().signal,
};
function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
function mockFetch() {
  return vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();
}
function successes() {
  return mockFetch()
    .mockResolvedValueOnce(reply(session))
    .mockResolvedValueOnce(reply(posts));
}

describe('Bluesky adapter', () => {
  it('authenticates with the app password and normalizes fixture posts', async () => {
    const fetcher = successes();
    const result = await createBlueskyAdapter(fetcher, clock).fetchSince(input);
    expect(result.mentions).toHaveLength(2);
    result.mentions.forEach((mention) => {
      rawMentionSchema.parse(mention);
    });
    expect(result.nextCursor).toBe('2026-10-13T12:00:00.000Z');
    expect(result.costUsd).toBe(0);
    expect(result.mentions[0]).toEqual({
      sourceType: 'bluesky',
      externalId: posts.posts[0]?.uri,
      url: 'https://bsky.app/profile/did%3Aplc%3Afixtureauthor/post/fixture1',
      author: 'author.example.test',
      text: 'Example is a fictional fixture product.',
      createdAt: new Date('2026-10-13T10:00:00Z'),
    });
    const [loginUrl, loginInit] = fetcher.mock.calls[0] ?? [];
    expect(loginUrl?.pathname).toBe('/xrpc/com.atproto.server.createSession');
    expect(loginUrl?.href).not.toContain('fixture-password');
    expect(loginInit?.body).toBe(
      JSON.stringify({
        identifier: input.config.handle,
        password: input.config.appPassword,
      }),
    );
    expect(loginInit?.redirect).toBe('error');
    const [searchUrl, searchInit] = fetcher.mock.calls[1] ?? [];
    expect(searchUrl?.searchParams.get('q')).toBe('Example');
    expect(searchUrl?.searchParams.get('sort')).toBe('latest');
    expect(searchUrl?.searchParams.get('since')).toBe(
      '2026-10-12T12:00:00.000Z',
    );
    expect(searchUrl?.searchParams.get('until')).toBe(result.nextCursor);
    expect(new Headers(searchInit?.headers).get('Authorization')).toBe(
      'Bearer fixture-access-token',
    );
    expect(new Headers(searchInit?.headers).get('atproto-proxy')).toBe(
      'did:web:api.bsky.app#bsky_appview',
    );
    expect(searchInit?.signal).toBeDefined();
  });

  it('reuses a session across polls without another login', async () => {
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(reply(posts))
      .mockResolvedValueOnce(reply(posts));
    const adapter = createBlueskyAdapter(fetcher, clock);
    const first = await adapter.fetchSince(input);
    await adapter.fetchSince({ ...input, cursor: first.nextCursor });
    expect(
      fetcher.mock.calls.filter(([url]) =>
        url.pathname.endsWith('createSession'),
      ),
    ).toHaveLength(1);
    expect(
      fetcher.mock.calls.filter(([url]) =>
        url.pathname.endsWith('searchPosts'),
      ),
    ).toHaveLength(2);
  });

  it.each([400, 401])(
    'refreshes an expired access token once (HTTP %s)',
    async (status) => {
      const updated = {
        ...session,
        accessJwt: 'renewed-access',
        refreshJwt: 'renewed-refresh',
      };
      const fetcher = mockFetch()
        .mockResolvedValueOnce(reply(session))
        .mockResolvedValueOnce(reply({ error: 'ExpiredToken' }, status))
        .mockResolvedValueOnce(reply(updated))
        .mockResolvedValueOnce(reply(posts))
        .mockResolvedValueOnce(reply(posts));
      const adapter = createBlueskyAdapter(fetcher, clock);
      const result = await adapter.fetchSince(input);
      await adapter.fetchSince({ ...input, cursor: result.nextCursor });
      expect(result.mentions).toHaveLength(2);
      expect(
        fetcher.mock.calls.filter(([url]) =>
          url.pathname.endsWith('createSession'),
        ),
      ).toHaveLength(1);
      expect(
        fetcher.mock.calls.filter(([url]) =>
          url.pathname.endsWith('refreshSession'),
        ),
      ).toHaveLength(1);
      expect(
        new Headers(fetcher.mock.calls[2]?.[1].headers).get('Authorization'),
      ).toBe('Bearer fixture-refresh-token');
      expect(
        new Headers(fetcher.mock.calls[3]?.[1].headers).get('Authorization'),
      ).toBe('Bearer renewed-access');
      expect(
        new Headers(fetcher.mock.calls[4]?.[1].headers).get('Authorization'),
      ).toBe('Bearer renewed-access');
    },
  );

  it('shares login and refresh rotation across concurrent polls', async () => {
    const updated = {
      ...session,
      accessJwt: 'shared-new-access',
      refreshJwt: 'shared-new-refresh',
    };
    const fetcher = mockFetch().mockImplementation((url, init) => {
      if (url.pathname.endsWith('createSession'))
        return Promise.resolve(reply(session));
      if (url.pathname.endsWith('refreshSession'))
        return Promise.resolve(reply(updated));
      const token = new Headers(init.headers).get('Authorization');
      return Promise.resolve(
        token === 'Bearer fixture-access-token'
          ? reply({ error: 'ExpiredToken' }, 401)
          : reply(posts),
      );
    });
    const adapter = createBlueskyAdapter(fetcher, clock);
    const results = await Promise.all([
      adapter.fetchSince(input),
      adapter.fetchSince(input),
    ]);
    expect(results.map((result) => result.mentions.length)).toEqual([2, 2]);
    expect(
      fetcher.mock.calls.filter(([url]) =>
        url.pathname.endsWith('createSession'),
      ),
    ).toHaveLength(1);
    expect(
      fetcher.mock.calls.filter(([url]) =>
        url.pathname.endsWith('refreshSession'),
      ),
    ).toHaveLength(1);
  });

  it('logs in again only after a failed refresh', async () => {
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(reply({ error: 'ExpiredToken' }, 401))
      .mockResolvedValueOnce(reply({ error: 'InvalidToken' }, 401))
      .mockResolvedValueOnce(
        reply({ ...session, accessJwt: 'new-login-access' }),
      )
      .mockResolvedValueOnce(reply(posts));
    const result = await createBlueskyAdapter(fetcher, clock).fetchSince(input);
    expect(result.mentions).toHaveLength(2);
    expect(
      fetcher.mock.calls.map(([url]) => url.pathname.split('.').at(-1)),
    ).toEqual([
      'createSession',
      'searchPosts',
      'refreshSession',
      'createSession',
      'searchPosts',
    ]);
  });

  it('stops instead of logging in again when told to stop during session refresh', async () => {
    const owner = new AbortController();
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockImplementationOnce(() => {
        owner.abort();
        return Promise.resolve(reply({ error: 'ExpiredToken' }, 401));
      });
    const result = await createBlueskyAdapter(fetcher, clock).fetchSince({
      ...input,
      signal: owner.signal,
    });
    expect(result).toEqual({ mentions: [], nextCursor: null, costUsd: 0 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('evicts failed recovery and preserves both errors if refresh and login fail', async () => {
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(reply({ error: 'ExpiredToken' }, 401))
      .mockResolvedValueOnce(reply({ error: 'InvalidToken' }, 401))
      .mockResolvedValueOnce(reply({ error: 'AuthenticationRequired' }, 401));
    const adapter = createBlueskyAdapter(fetcher, clock);
    await expect(adapter.fetchSince(input)).rejects.toThrow(
      'session recovery failed',
    );
    fetcher
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(reply(posts));
    expect((await adapter.fetchSince(input)).mentions).toHaveLength(2);
  });

  it('quotes multi-word terms and returns overlap matches without regressing its watermark', async () => {
    const cursor = '2026-10-13T12:05:00.000Z';
    const late = {
      ...posts.posts[0],
      record: { ...posts.posts[0]?.record, createdAt: '2026-10-13T11:59:00Z' },
    };
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(reply({ posts: [late] }));
    const result = await createBlueskyAdapter(fetcher, clock).fetchSince({
      ...input,
      cursor,
      keywords: ['monie point'],
    });
    expect(result.mentions).toHaveLength(1);
    expect(result.nextCursor).toBe(cursor);
    expect(fetcher.mock.calls[1]?.[0].searchParams.get('since')).toBe(
      '2026-10-13T11:50:00.000Z',
    );
    expect(fetcher.mock.calls[1]?.[0].searchParams.get('q')).toBe(
      '"monie point"',
    );
  });

  it('drains opaque cursors independently for keywords and dedupes URIs', async () => {
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(
        reply({ posts: [posts.posts[0]], cursor: 'next-page' }),
      )
      .mockResolvedValueOnce(reply({ posts: [posts.posts[1]] }))
      .mockResolvedValueOnce(reply(posts));
    const result = await createBlueskyAdapter(fetcher, clock).fetchSince({
      ...input,
      keywords: ['Example', 'Other', 'Example', ' '],
    });
    expect(result.mentions).toHaveLength(2);
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(fetcher.mock.calls[2]?.[0].searchParams.get('cursor')).toBe(
      'next-page',
    );
    expect(fetcher.mock.calls[3]?.[0].searchParams.get('cursor')).toBeNull();
    expect(fetcher.mock.calls[3]?.[0].searchParams.get('q')).toBe('Other');
  });

  it('uses the fixed poll watermark rather than a user-supplied future creation date', async () => {
    const future = {
      ...posts.posts[0],
      record: { ...posts.posts[0]?.record, createdAt: '2099-01-01T00:00:00Z' },
    };
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(reply({ posts: [future] }));
    const result = await createBlueskyAdapter(fetcher, clock).fetchSince({
      ...input,
      cursor: '2026-10-13T09:00:00Z',
    });
    expect(result.nextCursor).toBe('2026-10-13T12:00:00.000Z');
    expect(result.mentions[0]?.createdAt).toEqual(
      new Date('2099-01-01T00:00:00Z'),
    );
    expect(fetcher.mock.calls[1]?.[0].searchParams.get('since')).toBe(
      '2026-10-13T08:45:00.000Z',
    );
  });

  it('preserves empty/null cursors and ignores textless embed posts', async () => {
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(
        reply({
          posts: [
            {
              ...posts.posts[0],
              record: { ...posts.posts[0]?.record, text: '' },
            },
          ],
        }),
      );
    expect(
      await createBlueskyAdapter(fetcher, clock).fetchSince(input),
    ).toEqual({ mentions: [], nextCursor: null, costUsd: 0 });
    fetcher
      .mockReset()
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(reply({ posts: [] }));
    expect(
      (
        await createBlueskyAdapter(fetcher, clock).fetchSince({
          ...input,
          cursor: '2026-10-13T09:00:00Z',
        })
      ).nextCursor,
    ).toBe('2026-10-13T09:00:00Z');
  });

  it('is off without both credentials and skips empty keyword queries', async () => {
    const fetcher = mockFetch();
    const adapter = createBlueskyAdapter(fetcher, clock);
    await adapter.fetchSince({
      ...input,
      config: { ...input.config, handle: undefined },
    });
    await adapter.fetchSince({
      ...input,
      config: { ...input.config, appPassword: undefined },
    });
    await adapter.fetchSince({ ...input, keywords: [' '] });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('splits a full terminal page by time to drain a truncated window', async () => {
    const generated = Array.from({ length: 9 }, (value, index) => ({
      ...posts.posts[0],
      uri: `at://did:plc:fixtureauthor/app.bsky.feed.post/id${String(index)}`,
      indexedAt: new Date(
        Date.parse('2026-10-13T10:00:00Z') + index * 60_000,
      ).toISOString(),
    }));
    const fetcher = mockFetch().mockImplementation((url) => {
      if (url.pathname.endsWith('createSession'))
        return Promise.resolve(reply(session));
      const lower = Date.parse(url.searchParams.get('since') ?? '');
      const upper = Date.parse(url.searchParams.get('until') ?? '');
      const matches = generated.filter(
        (post) =>
          Date.parse(post.indexedAt) >= lower &&
          Date.parse(post.indexedAt) < upper,
      );
      return Promise.resolve(
        reply({ posts: matches.slice(0, 2), hitsTotal: matches.length }),
      );
    });
    const result = await createBlueskyAdapter(fetcher, clock).fetchSince({
      ...input,
      config: { ...input.config, pageSize: 2 },
    });
    expect(result.mentions).toHaveLength(9);
    expect(result.nextCursor).toBe('2026-10-13T12:00:00.000Z');
  });

  it('fails on saturated milliseconds instead of dropping tied posts', async () => {
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockImplementation(() => Promise.resolve(reply(posts)));
    await expect(
      createBlueskyAdapter(fetcher, clock).fetchSince({
        ...input,
        config: { ...input.config, pageSize: 2 },
      }),
    ).rejects.toThrow('minimum time-window');
    expect(fetcher.mock.calls.length).toBeLessThan(40);
  });

  it('rejects repeated or stalled cursors without partial progress', async () => {
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockImplementation(() =>
        Promise.resolve(reply({ ...posts, cursor: 'same' })),
      );
    await expect(
      createBlueskyAdapter(fetcher, clock).fetchSince(input),
    ).rejects.toThrow('stalled pagination cursor');
    const emptyPage = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValue(reply({ posts: [], cursor: 'next' }));
    await expect(
      createBlueskyAdapter(emptyPage, clock).fetchSince(input),
    ).rejects.toThrow('stalled pagination cursor');
  });

  it('rejects login/search failures without echoing credentials', async () => {
    const login = mockFetch().mockResolvedValue(
      reply({ message: 'fixture-password' }, 401),
    );
    await expect(
      createBlueskyAdapter(login, clock).fetchSince(input),
    ).rejects.toThrow('Bluesky login failed: HTTP 401');
    const failure = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValue(reply({ message: 'fixture-access-token' }, 429));
    await expect(
      createBlueskyAdapter(failure, clock).fetchSince(input),
    ).rejects.toThrow('Bluesky search failed: HTTP 429');
  });

  it('validates API responses and rejects mismatched author identities', async () => {
    const invalid = {
      ...posts.posts[0],
      author: { did: 'did:plc:someoneelse', handle: 'someone.example.test' },
    };
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(reply({ posts: [invalid] }));
    await expect(
      createBlueskyAdapter(fetcher, clock).fetchSince(input),
    ).rejects.toThrow('URI does not match');
    const inactive = mockFetch().mockResolvedValue(
      reply({ ...session, active: false }),
    );
    await expect(
      createBlueskyAdapter(inactive, clock).fetchSince(input),
    ).rejects.toThrow('not active');
  });

  it('rejects insecure or credential-bearing service origins', () => {
    expect(() =>
      blueskyConfigSchema.parse({
        ...input.config,
        serviceUrl: 'http://example.test',
      }),
    ).toThrow();
    expect(() =>
      blueskyConfigSchema.parse({
        ...input.config,
        serviceUrl: 'https://user:password@example.test',
      }),
    ).toThrow();
  });
});
