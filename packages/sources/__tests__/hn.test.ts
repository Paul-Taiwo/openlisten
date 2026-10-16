import { rawMentionSchema } from '@openlisten/core';
import { describe, expect, it, vi } from 'vitest';

import { createHackerNewsAdapter } from '../src/hn/createHackerNewsAdapter.ts';
import { hnConfigSchema } from '../src/schemas.ts';
import fixture from './fixtures/hn.json';
import recorded from './fixtures/hn-recorded.json';

interface TestHit {
  objectID: string;
  author: string | null;
  title: string | null;
  story_text: string | null;
  comment_text: string | null;
  created_at_i: number;
}

const nowSeconds = 1_720_000_003;
const clock = () => new Date(nowSeconds * 1000);
const input = {
  config: hnConfigSchema.parse({
    hitsPerPage: 100,
    timeoutMs: 10_000,
    initialLookbackHours: 24,
    overlapMinutes: 0,
  }),
  cursor: null,
  keywords: ['Example'],
  negativeKeywords: [],
  packs: [],
  signal: new AbortController().signal,
};

function mockFetch() {
  return vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();
}

function reply(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    headers: { 'Content-Type': 'application/json' },
  });
}

function search(hits: TestHit[], lifetimeCount = hits.length) {
  const ordered = [...hits].sort((a, b) => b.created_at_i - a.created_at_i);
  return mockFetch().mockImplementation((url) => {
    const filters = (url.searchParams.get('numericFilters') ?? '').split(',');
    const lower = Number(filters[0]?.split('>=')[1]);
    const upper =
      filters[1] === undefined ? Infinity : Number(filters[1].split('<=')[1]);
    const limit = Number(url.searchParams.get('hitsPerPage'));
    const matching = ordered.filter(
      (hit) => hit.created_at_i >= lower && hit.created_at_i <= upper,
    );
    return Promise.resolve(
      reply({
        hits: matching.slice(0, limit),
        nbHits: lifetimeCount,
        nbPages: 10,
      }),
    );
  });
}

function hit(id: number, timestamp = nowSeconds - id): TestHit {
  return {
    objectID: String(id),
    author: 'fixture_author',
    title: `Example ${String(id)}`,
    story_text: null,
    comment_text: null,
    created_at_i: timestamp,
  };
}

describe('Hacker News adapter', () => {
  it('accepts a recorded Algolia response regardless of lifetime counts', async () => {
    const fetcher = mockFetch().mockResolvedValue(reply(recorded));
    const result = await createHackerNewsAdapter(
      fetcher,
      () => new Date(0),
    ).fetchSince(input);
    expect(result.mentions).toHaveLength(2);
    result.mentions.forEach((mention) => rawMentionSchema.parse(mention));
    expect(result.nextCursor).not.toBeNull();
  });

  it('normalizes stories, HTML comments, entities and discussion URLs', async () => {
    const fetcher = search(fixture.hits);
    const result = await createHackerNewsAdapter(fetcher, clock).fetchSince(
      input,
    );
    expect(result.nextCursor).toBe('1720000002');
    expect(result.costUsd).toBe(0);
    expect(result.mentions).toHaveLength(2);
    result.mentions.forEach((mention) => rawMentionSchema.parse(mention));
    expect(
      result.mentions.find((mention) => mention.externalId === '41000001'),
    ).toEqual({
      sourceType: 'hn',
      externalId: '41000001',
      url: 'https://news.ycombinator.com/item?id=41000001',
      author: 'fixture_builder',
      text: 'Show HN: Example listening tool\n\nA fictional product for fixture tests',
      createdAt: new Date(1720000001000),
    });
    expect(
      result.mentions.find((mention) => mention.externalId === '41000002')
        ?.text,
    ).toBe('Can Example notify me about bugs?');
    const [url, options] = fetcher.mock.calls[0] ?? [];
    expect(url?.pathname).toBe('/api/v1/search_by_date');
    expect(url?.searchParams.get('tags')).toBe('(story,comment)');
    expect(options?.signal).toBeDefined();
  });

  it('uses the first-poll lookback even for a large lifetime history', async () => {
    const fetcher = search([hit(1), hit(2, nowSeconds - 86_401)], 249_918);
    const result = await createHackerNewsAdapter(fetcher, clock).fetchSince(
      input,
    );
    expect(result.mentions.map((mention) => mention.externalId)).toEqual(['1']);
    expect(fetcher.mock.calls[0]?.[0].searchParams.get('numericFilters')).toBe(
      `created_at_i>=${String(nowSeconds - 86_400)}`,
    );
    expect(result.nextCursor).toBe(String(nowSeconds - 1));
  });

  it('drains a window larger than 1000 without page-number offsets', async () => {
    const hits = Array.from({ length: 2501 }, (value, index) => hit(index + 1));
    const fetcher = search(hits, 249_918);
    const result = await createHackerNewsAdapter(fetcher, clock).fetchSince(
      input,
    );
    expect(result.mentions).toHaveLength(2501);
    expect(result.nextCursor).toBe(String(nowSeconds - 1));
    expect(fetcher.mock.calls.length).toBeGreaterThan(10);
    fetcher.mock.calls.forEach(([url]) => {
      expect(url.searchParams.has('page')).toBe(false);
    });
    expect(
      fetcher.mock.calls[1]?.[0].searchParams.get('numericFilters'),
    ).toContain('created_at_i<=');
  });

  it('keeps fetched pages and the old cursor when told to stop before the next page', async () => {
    const hits = Array.from({ length: 2501 }, (value, index) => hit(index + 1));
    const paged = search(hits, 249_918);
    const owner = new AbortController();
    const fetcher = mockFetch().mockImplementation(async (url, init) => {
      const response = await paged(url, init);
      owner.abort();
      return response;
    });
    const cursor = String(nowSeconds - 3600);
    const result = await createHackerNewsAdapter(fetcher, clock).fetchSince({
      ...input,
      cursor,
      signal: owner.signal,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result.mentions.length).toBeGreaterThan(0);
    expect(result.nextCursor).toBe(cursor);
  });

  it('expands a stalled boundary to retrieve all same-second posts and terminates', async () => {
    const fetcher = search(
      Array.from({ length: 7 }, (value, index) =>
        hit(index + 1, nowSeconds - 1),
      ),
    );
    const result = await createHackerNewsAdapter(fetcher, clock).fetchSince({
      ...input,
      config: { ...input.config, hitsPerPage: 2 },
    });
    expect(result.mentions).toHaveLength(7);
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(
      fetcher.mock.calls.map(([url]) => url.searchParams.get('hitsPerPage')),
    ).toEqual(['2', '2', '4', '8']);
  });

  it('fails explicitly for a saturated second without looping or skipping posts', async () => {
    const fetcher = search(
      Array.from({ length: 1001 }, (value, index) =>
        hit(index + 1, nowSeconds - 1),
      ),
    );
    await expect(
      createHackerNewsAdapter(fetcher, clock).fetchSince({
        ...input,
        config: { ...input.config, hitsPerPage: 1000 },
      }),
    ).rejects.toThrow('timestamp exceeds the API page limit');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('dedupes inclusive boundaries and repeated keywords', async () => {
    const fetcher = search([hit(1), hit(2), hit(3)]);
    const result = await createHackerNewsAdapter(fetcher, clock).fetchSince({
      ...input,
      config: { ...input.config, hitsPerPage: 2 },
      keywords: [' Example ', 'Other', 'Example', ''],
    });
    expect(result.mentions).toHaveLength(3);
    expect(
      new Set(fetcher.mock.calls.map(([url]) => url.searchParams.get('query'))),
    ).toEqual(new Set(['Example', 'Other']));
  });

  it('includes the cursor second and never moves backwards', async () => {
    const fetcher = search(fixture.hits);
    const result = await createHackerNewsAdapter(fetcher, clock).fetchSince({
      ...input,
      cursor: '1720000002',
    });
    expect(result.mentions.map((mention) => mention.externalId)).toEqual([
      '41000002',
    ]);
    expect(result.nextCursor).toBe('1720000002');
  });

  it('re-reads the overlap window for late-indexed posts', async () => {
    const cursor = nowSeconds - 60;
    const late = hit(1, cursor - 5 * 60);
    const fetcher = search([late, hit(2, cursor - 20 * 60)]);
    const result = await createHackerNewsAdapter(fetcher, clock).fetchSince({
      ...input,
      config: { ...input.config, overlapMinutes: 15 },
      cursor: String(cursor),
    });
    expect(result.mentions.map((mention) => mention.externalId)).toEqual(['1']);
    expect(fetcher.mock.calls[0]?.[0].searchParams.get('numericFilters')).toBe(
      `created_at_i>=${String(cursor - 15 * 60)}`,
    );
    expect(result.nextCursor).toBe(String(cursor));
  });

  it('preserves null and existing cursors on empty searches', async () => {
    const fetcher = search([]);
    const adapter = createHackerNewsAdapter(fetcher, clock);
    expect((await adapter.fetchSince(input)).nextCursor).toBeNull();
    expect(
      (await adapter.fetchSince({ ...input, cursor: '1720000010' })).nextCursor,
    ).toBe('1720000010');
  });

  it('does not fetch for empty keywords', async () => {
    const fetcher = mockFetch();
    expect(
      await createHackerNewsAdapter(fetcher, clock).fetchSince({
        ...input,
        keywords: [' '],
      }),
    ).toEqual({ mentions: [], nextCursor: null, costUsd: 0 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps missing authors null and skips deleted content', async () => {
    const fetcher = search([
      { ...hit(1), author: null },
      { ...hit(2), author: null, title: null },
    ]);
    const result = await createHackerNewsAdapter(fetcher, clock).fetchSince(
      input,
    );
    expect(result.mentions).toHaveLength(1);
    expect(result.mentions[0]?.author).toBeNull();
    expect(rawMentionSchema.parse(result.mentions[0]).author).toBeNull();
  });

  it.each([
    'Vec<T> in Rust',
    'Why x<y matters & a <b>bold</b> claim',
    'AT&T and literal &amp; in a title',
  ])('preserves plain-text title characters: %s', async (title) => {
    const fetcher = search([{ ...hit(1), title: `  ${title}  ` }]);
    const result = await createHackerNewsAdapter(fetcher, clock).fetchSince(
      input,
    );
    expect(result.mentions[0]?.text).toBe(title);
  });

  it('decodes entities without interpreting decoded tag characters as markup', async () => {
    const fetcher = search([
      {
        ...hit(1),
        title: null,
        comment_text:
          '<p>A&#x2F;B &amp; C <b>bold</b></p><p>&lt;example&gt;&nbsp;&#128512;</p>',
      },
    ]);
    const result = await createHackerNewsAdapter(fetcher, clock).fetchSince(
      input,
    );
    expect(result.mentions[0]?.text).toBe('A/B & C bold <example> 😀');
  });

  it('rejects malformed API responses and cursor input', async () => {
    const fetcher = mockFetch().mockResolvedValue(
      reply({ hits: [{ objectID: 12 }] }),
    );
    await expect(
      createHackerNewsAdapter(fetcher, clock).fetchSince(input),
    ).rejects.toThrow();
    fetcher.mockClear();
    await expect(
      createHackerNewsAdapter(fetcher, clock).fetchSince({
        ...input,
        cursor: 'invalid',
      }),
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not return partial progress after a later request fails', async () => {
    const fetcher = mockFetch()
      .mockResolvedValueOnce(reply({ hits: [hit(1), hit(2)] }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    await expect(
      createHackerNewsAdapter(fetcher, clock).fetchSince({
        ...input,
        config: { ...input.config, hitsPerPage: 2 },
      }),
    ).rejects.toThrow('HTTP 429');
  });
});
