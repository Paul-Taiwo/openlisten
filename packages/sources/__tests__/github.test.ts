import { rawMentionSchema } from '@openlisten/core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createGitHubAdapter } from '../src/github/createGitHubAdapter.ts';
import { githubConfigSchema } from '../src/schemas.ts';
import issues from './fixtures/github-issues.json';
import discussions from './fixtures/github-discussions.json';

const clock = () => new Date('2026-10-13T12:00:00Z');
const input = {
  config: githubConfigSchema.parse({
    token: 'fixture-github-token',
    pageSize: 100,
    timeoutMs: 10_000,
    initialLookbackHours: 24,
    overlapMinutes: 15,
    retryAttempts: 2,
    backoffMs: 60_000,
    maxBackoffMs: 300_000,
  }),
  cursor: null,
  keywords: ['Example'],
  negativeKeywords: [],
  packs: [],
  signal: new AbortController().signal,
};
const emptyIssues = { ...issues, items: [], total_count: 0 };
const emptyDiscussions = {
  data: {
    search: {
      discussionCount: 0,
      nodes: [],
      pageInfo: { hasNextPage: false, endCursor: null },
    },
  },
};

function reply(
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}
function mockFetch() {
  return vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();
}
function successes() {
  return mockFetch()
    .mockResolvedValueOnce(reply(issues))
    .mockResolvedValueOnce(reply(discussions));
}

describe('GitHub adapter', () => {
  it('normalizes public issues and discussions from fixtures', async () => {
    const fetcher = successes();
    const result = await createGitHubAdapter(fetcher, clock).fetchSince(input);
    expect(result.mentions).toHaveLength(3);
    result.mentions.forEach((mention) => {
      rawMentionSchema.parse(mention);
    });
    expect(result.nextCursor).toBe('2026-10-13T11:00:00.000Z');
    expect(result.costUsd).toBe(0);
    expect(result.mentions[0]).toEqual({
      sourceType: 'github',
      externalId: 'issue:101',
      url: issues.items[0]?.html_url,
      author: 'fixture-user',
      text: 'Example crashes\n\nThe fictional example fails on start.',
      createdAt: new Date('2026-10-13T10:30:00Z'),
    });
    expect(result.mentions[1]?.author).toBeNull();
    expect(result.mentions[2]?.externalId).toBe('discussion:D_fixture_1');
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url?.searchParams.get('q')).toContain('is:public');
    expect(url?.searchParams.get('q')).toContain('is:issue');
    expect(url?.searchParams.get('q')).toContain(
      'created:2026-10-12T12:00:00.000Z..2026-10-13T12:00:00.000Z',
    );
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      'Bearer fixture-github-token',
    );
    expect(new Headers(init?.headers).get('User-Agent')).toBe('openlisten');
    expect(init?.signal).toBeDefined();
    expect(fetcher.mock.calls[1]?.[0].pathname).toBe('/graphql');
    expect(fetcher.mock.calls[1]?.[1].body).toContain('type: DISCUSSION');
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'at://did:plc:fixture/app.bsky.feed.post/1',
    'http://github.com/fixture/example/issues/1',
  ])('rejects non-HTTPS issue and discussion URLs: %s', async (url) => {
    const fetcher = mockFetch().mockResolvedValueOnce(
      reply({
        ...issues,
        items: [{ ...issues.items[0], html_url: url }],
        total_count: 1,
      }),
    );
    await expect(
      createGitHubAdapter(fetcher, clock).fetchSince(input),
    ).rejects.toThrow();
    fetcher
      .mockReset()
      .mockResolvedValueOnce(reply(emptyIssues))
      .mockResolvedValueOnce(
        reply({
          data: {
            search: {
              ...discussions.data.search,
              nodes: [{ ...discussions.data.search.nodes[0], url }],
            },
          },
        }),
      );
    await expect(
      createGitHubAdapter(fetcher, clock).fetchSince(input),
    ).rejects.toThrow();
  });

  it('drains REST and GraphQL pagination before advancing', async () => {
    const firstDiscussion = {
      data: {
        search: {
          ...discussions.data.search,
          discussionCount: 2,
          pageInfo: { hasNextPage: true, endCursor: 'next' },
        },
      },
    };
    const secondDiscussion = {
      data: {
        search: {
          ...discussions.data.search,
          discussionCount: 2,
          nodes: [{ ...discussions.data.search.nodes[0], id: 'D_fixture_2' }],
        },
      },
    };
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply({ ...issues, items: [issues.items[0]] }))
      .mockResolvedValueOnce(reply({ ...issues, items: [issues.items[1]] }))
      .mockResolvedValueOnce(reply(firstDiscussion))
      .mockResolvedValueOnce(reply(secondDiscussion));
    const result = await createGitHubAdapter(fetcher, clock).fetchSince({
      ...input,
      config: { ...input.config, pageSize: 1 },
    });
    expect(result.mentions).toHaveLength(4);
    expect(fetcher.mock.calls[1]?.[0].searchParams.get('page')).toBe('2');
    expect(fetcher.mock.calls[3]?.[1].body).toContain('"after":"next"');
  });

  it('dedupes keywords and replays the cursor second', async () => {
    const fetcher = successes();
    const result = await createGitHubAdapter(fetcher, clock).fetchSince({
      ...input,
      cursor: '2026-10-13T10:00:00Z',
      keywords: [' Example ', 'Example', ''],
    });
    expect(result.mentions).toHaveLength(3);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0]?.[0].searchParams.get('q')).toContain(
      'created:2026-10-13T09:45:00.000Z',
    );
  });

  it('preserves empty cursors and stays off without a token', async () => {
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(emptyIssues))
      .mockResolvedValueOnce(reply(emptyDiscussions));
    expect(await createGitHubAdapter(fetcher, clock).fetchSince(input)).toEqual(
      { mentions: [], nextCursor: null, costUsd: 0 },
    );
    fetcher.mockClear();
    expect(
      (
        await createGitHubAdapter(fetcher, clock).fetchSince({
          ...input,
          config: { ...input.config, token: undefined },
          cursor: '2026-10-13T10:00:00Z',
        })
      ).nextCursor,
    ).toBe('2026-10-13T10:00:00Z');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('honors Retry-After even on secondary rate limits', async () => {
    const fetcher = mockFetch()
      .mockResolvedValueOnce(
        reply({ message: 'secondary rate limit' }, 429, {
          'retry-after': '90',
          'x-ratelimit-remaining': '10',
          'x-ratelimit-reset': '1791896400',
        }),
      )
      .mockResolvedValueOnce(reply(issues))
      .mockResolvedValueOnce(reply(discussions));
    const wait = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();
    await createGitHubAdapter(fetcher, clock, wait).fetchSince(input);
    expect(wait).toHaveBeenCalledExactlyOnceWith(90_000);
  });

  it('uses short explicit Retry-After values and HTTP dates instead of fallback backoff', async () => {
    const wait = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();
    const fetcher = mockFetch()
      .mockResolvedValueOnce(
        reply({ message: 'rate limited' }, 429, { 'retry-after': '2' }),
      )
      .mockResolvedValueOnce(reply(issues))
      .mockResolvedValueOnce(reply(discussions));
    await createGitHubAdapter(fetcher, clock, wait).fetchSince(input);
    expect(wait).toHaveBeenCalledExactlyOnceWith(2000);
    wait.mockClear();
    fetcher
      .mockReset()
      .mockResolvedValueOnce(
        reply({ message: 'rate limited' }, 429, {
          'retry-after': new Date(clock().getTime() + 90_000).toUTCString(),
        }),
      )
      .mockResolvedValueOnce(reply(issues))
      .mockResolvedValueOnce(reply(discussions));
    await createGitHubAdapter(fetcher, clock, wait).fetchSince(input);
    expect(wait).toHaveBeenCalledExactlyOnceWith(90_000);
  });

  it('honors primary reset headers and backs off exponentially', async () => {
    const reset = String(clock().getTime() / 1000 + 120);
    const fetcher = mockFetch()
      .mockResolvedValueOnce(
        reply({ message: 'rate limit exceeded' }, 403, {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': reset,
        }),
      )
      .mockResolvedValueOnce(reply({ message: 'secondary rate limit' }, 403))
      .mockResolvedValueOnce(reply(issues))
      .mockResolvedValueOnce(reply(discussions));
    const wait = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();
    await createGitHubAdapter(fetcher, clock, wait).fetchSince(input);
    expect(wait.mock.calls).toEqual([[120_000], [120_000]]);
  });

  it('pauses after a successful response exhausts its rate budget', async () => {
    const fetcher = mockFetch()
      .mockResolvedValueOnce(
        reply(issues, 200, {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(clock().getTime() / 1000 + 90),
        }),
      )
      .mockResolvedValueOnce(reply(discussions));
    const wait = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();
    await createGitHubAdapter(fetcher, clock, wait).fetchSince(input);
    expect(wait).toHaveBeenCalledExactlyOnceWith(90_000);
  });

  it('retries GraphQL HTTP-200 rate errors without returning partial results', async () => {
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(issues))
      .mockResolvedValueOnce(
        reply({
          errors: [
            { type: 'RATE_LIMITED', message: 'ignored untrusted error text' },
          ],
        }),
      )
      .mockResolvedValueOnce(reply(discussions));
    const wait = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();
    expect(
      (await createGitHubAdapter(fetcher, clock, wait).fetchSince(input))
        .mentions,
    ).toHaveLength(3);
    expect(wait).toHaveBeenCalledExactlyOnceWith(60_000);
  });

  it('stops at retry/max-wait limits without logging credentials', async () => {
    const fetcher = mockFetch().mockImplementation(() =>
      Promise.resolve(
        reply({ message: 'fixture-github-token rate limit' }, 429),
      ),
    );
    const wait = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();
    await expect(
      createGitHubAdapter(fetcher, clock, wait).fetchSince(input),
    ).rejects.toThrow('retry limit reached');
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(wait.mock.calls).toEqual([[60_000], [120_000]]);
    fetcher.mockClear();
    await expect(
      createGitHubAdapter(fetcher, clock, wait).fetchSince({
        ...input,
        config: { ...input.config, maxBackoffMs: 1000 },
      }),
    ).rejects.toThrow('requires a later poll');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([200, 401, 429])(
    'reports non-JSON response bodies explicitly (HTTP %s)',
    async (status) => {
      const fetcher = mockFetch().mockResolvedValueOnce(
        new Response('fixture-github-token', { status }),
      );
      const parse = createGitHubAdapter(fetcher, clock).fetchSince(input);
      await expect(parse).rejects.toThrow(
        `GitHub returned a non-JSON response: HTTP ${String(status)}`,
      );
    },
  );

  it('returns late-indexed posts inside overlap without moving the cursor backwards', async () => {
    const created = '2026-10-13T10:59:00Z';
    const cursor = '2026-10-13T11:00:00.000Z';
    const fetcher = mockFetch()
      .mockResolvedValueOnce(
        reply({
          ...issues,
          total_count: 1,
          items: [{ ...issues.items[0], created_at: created }],
        }),
      )
      .mockResolvedValueOnce(reply(emptyDiscussions));
    const result = await createGitHubAdapter(fetcher, clock).fetchSince({
      ...input,
      cursor,
    });
    expect(result.mentions[0]?.createdAt).toEqual(new Date(created));
    expect(result.nextCursor).toBe(cursor);
    expect(fetcher.mock.calls[0]?.[0].searchParams.get('q')).toContain(
      'created:2026-10-13T10:45:00.000Z',
    );
  });

  it('does not retry permission errors', async () => {
    const fetcher = mockFetch().mockResolvedValue(
      reply({ message: 'not allowed' }, 403),
    );
    const wait = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();
    await expect(
      createGitHubAdapter(fetcher, clock, wait).fetchSince(input),
    ).rejects.toThrow('HTTP 403');
    expect(wait).not.toHaveBeenCalled();
  });

  it('splits oversized search windows instead of stalling at 1000 results', async () => {
    const start = Date.parse('2026-10-12T12:00:00Z');
    const items = Array.from({ length: 1100 }, (value, index) => ({
      ...issues.items[0],
      id: index + 1,
      html_url: `https://github.com/fixture/example/issues/${String(index + 1)}`,
      created_at: new Date(start + index * 60_000).toISOString(),
    }));
    const fetcher = mockFetch().mockImplementation((url) => {
      if (url.pathname === '/graphql')
        return Promise.resolve(reply(emptyDiscussions));
      const range = /created:([^ ]+)\.\.([^ ]+)/.exec(
        url.searchParams.get('q') ?? '',
      );
      const lower = Date.parse(range?.[1] ?? '');
      const upper = Date.parse(range?.[2] ?? '');
      const matching = items.filter(
        (item) =>
          Date.parse(item.created_at) >= lower &&
          Date.parse(item.created_at) <= upper,
      );
      const page = Number(url.searchParams.get('page'));
      const size = Number(url.searchParams.get('per_page'));
      return Promise.resolve(
        reply({
          total_count: matching.length,
          incomplete_results: false,
          items: matching.slice((page - 1) * size, page * size),
        }),
      );
    });
    const result = await createGitHubAdapter(fetcher, clock).fetchSince(input);
    expect(result.mentions).toHaveLength(1100);
    expect(fetcher.mock.calls.length).toBeGreaterThan(10);
  });

  it('splits oversized discussion searches and drains their GraphQL cursors', async () => {
    const start = Date.parse('2026-10-12T12:00:00Z');
    const nodes = Array.from({ length: 1100 }, (value, index) => ({
      ...discussions.data.search.nodes[0],
      id: `D_${String(index)}`,
      url: `https://github.com/fixture/example/discussions/${String(index)}`,
      createdAt: new Date(start + index * 60_000).toISOString(),
    }));
    const bodySchema = z.object({
      variables: z.object({
        query: z.string(),
        first: z.number(),
        after: z.string().nullable(),
      }),
    });
    const fetcher = mockFetch().mockImplementation((url, init) => {
      if (url.pathname === '/search/issues')
        return Promise.resolve(reply(emptyIssues));
      const { variables } = bodySchema.parse(
        JSON.parse(z.string().parse(init.body)),
      );
      const range = /created:([^ ]+)\.\.([^ ]+)/.exec(variables.query);
      const lower = Date.parse(range?.[1] ?? '');
      const upper = Date.parse(range?.[2] ?? '');
      const matching = nodes.filter(
        (node) =>
          Date.parse(node.createdAt) >= lower &&
          Date.parse(node.createdAt) <= upper,
      );
      const offset = Number(variables.after ?? 0);
      const end = offset + variables.first;
      return Promise.resolve(
        reply({
          data: {
            search: {
              discussionCount: matching.length,
              nodes: matching.slice(offset, end),
              pageInfo: {
                hasNextPage: end < matching.length,
                endCursor: end < matching.length ? String(end) : null,
              },
            },
          },
        }),
      );
    });
    const result = await createGitHubAdapter(fetcher, clock).fetchSince(input);
    expect(result.mentions).toHaveLength(1100);
    expect(
      result.mentions.every((mention) =>
        mention.externalId.startsWith('discussion:'),
      ),
    ).toBe(true);
  });

  it('fails on malformed/incomplete responses and repeated GraphQL cursors', async () => {
    const malformed = mockFetch().mockResolvedValue(
      reply({ items: [{ id: 'wrong' }] }),
    );
    await expect(
      createGitHubAdapter(malformed, clock).fetchSince(input),
    ).rejects.toThrow();
    const incomplete = mockFetch().mockResolvedValue(
      reply({ ...issues, incomplete_results: true }),
    );
    await expect(
      createGitHubAdapter(incomplete, clock).fetchSince(input),
    ).rejects.toThrow('incomplete');
    const repeated = {
      data: {
        search: {
          ...discussions.data.search,
          pageInfo: { hasNextPage: true, endCursor: 'same' },
        },
      },
    };
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply(emptyIssues))
      .mockImplementation(() => Promise.resolve(reply(repeated)));
    await expect(
      createGitHubAdapter(fetcher, clock).fetchSince(input),
    ).rejects.toThrow('pagination cursor');
  });
});
