import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { createLobstersAdapter } from '../src/lobsters/createLobstersAdapter.ts';
import { lobstersConfigSchema } from '../src/schemas.ts';
import recordedStories from './fixtures/lobsters-newest-recorded.json';

const recordedComments = readFileSync(
  new URL('fixtures/lobsters-comments-recorded.rss', import.meta.url),
  'utf8',
);
const emptyComments =
  '<?xml version="1.0"?><rss version="2.0"><channel><title>c</title></channel></rss>';
const input = {
  config: lobstersConfigSchema.parse({ timeoutMs: 10_000 }),
  cursor: null,
  keywords: ['RAG', 'software'],
  negativeKeywords: [],
  packs: [],
  signal: new AbortController().signal,
};

interface TestStory {
  short_id: string;
  short_id_url: string;
  created_at: string;
  title: string;
  url: string;
  description: string;
  submitter_user: string;
}

const story = (
  id: string,
  createdAt: string,
  title = `RAG ${id}`,
): TestStory => ({
  short_id: id,
  short_id_url: `https://lobste.rs/s/${id}`,
  created_at: createdAt,
  title,
  url: '',
  description: '',
  submitter_user: 'fixture_user',
});

function site(pages: Record<string, unknown>, comments = emptyComments) {
  return vi
    .fn<(url: URL, init: RequestInit) => Promise<Response>>()
    .mockImplementation((url) => {
      if (url.pathname === '/comments.rss') {
        return Promise.resolve(new Response(comments));
      }
      const page = pages[url.pathname];
      return Promise.resolve(
        page === undefined
          ? new Response('', { status: 404 })
          : new Response(JSON.stringify(page)),
      );
    });
}

describe('Lobsters adapter', () => {
  it('reads recorded stories and comments, matching keywords', async () => {
    const fetcher = site({ '/newest.json': recordedStories }, recordedComments);
    const result = await createLobstersAdapter(fetcher).fetchSince(input);

    expect(result.mentions).toEqual([
      expect.objectContaining({
        sourceType: 'lobsters',
        externalId: 's/nsjjo3',
        url: 'https://lobste.rs/s/nsjjo3',
      }),
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(JSON.parse(result.nextCursor ?? '')).toEqual({
      stories: '2026-10-13T18:54:29.969Z',
      comments: '2026-10-13T20:07:45.000Z',
    });
  });

  it('reads only the first story page on the first poll', async () => {
    const fetcher = site({
      '/newest.json': [story('a1', '2026-10-13T10:00:00Z')],
      '/newest/page/2.json': [story('a0', '2026-10-12T10:00:00Z')],
    });
    await createLobstersAdapter(fetcher).fetchSince(input);
    expect(fetcher.mock.calls.map(([url]) => url.pathname)).toEqual([
      '/newest.json',
      '/comments.rss',
    ]);
  });

  it('pages back until it reaches the cursor, once per story', async () => {
    const fetcher = site({
      '/newest.json': [story('c3', '2026-10-13T10:00:00Z')],
      '/newest/page/2.json': [
        story('c3', '2026-10-13T10:00:00Z'),
        story('c2', '2026-10-12T10:00:00Z'),
      ],
      '/newest/page/3.json': [
        story('c1', '2026-10-11T10:00:00Z'),
        story('c0', '2026-10-10T10:00:00Z'),
      ],
    });
    const cursor = JSON.stringify({
      stories: '2026-10-11T10:00:00.000Z',
      comments: null,
    });
    const result = await createLobstersAdapter(fetcher).fetchSince({
      ...input,
      cursor,
    });
    expect(result.mentions.map((mention) => mention.externalId)).toEqual([
      's/c3',
      's/c2',
      's/c1',
    ]);
    expect(JSON.parse(result.nextCursor ?? '')).toEqual({
      stories: '2026-10-13T10:00:00.000Z',
      comments: null,
    });
  });

  it('matches comments on their own text and reads the username', async () => {
    const comments = `<?xml version="1.0"?><rss version="2.0"><channel><title>c</title>
      <item><title>Unrelated story</title><link>https://lobste.rs/c/abc123</link>
      <author>ada@lobste.rs (ada)</author><pubDate>Tue, 13 Oct 2026 15:00:00 -0500</pubDate>
      <description>&lt;p&gt;We use RAG for this&lt;/p&gt;</description></item>
      <item><title>RAG story</title><link>https://lobste.rs/c/def456</link>
      <author>bob@lobste.rs (bob)</author><pubDate>Tue, 13 Oct 2026 14:00:00 -0500</pubDate>
      <description>&lt;p&gt;Nice work&lt;/p&gt;</description></item>
      </channel></rss>`;
    const result = await createLobstersAdapter(
      site({ '/newest.json': [] }, comments),
    ).fetchSince(input);
    expect(result.mentions).toEqual([
      {
        sourceType: 'lobsters',
        externalId: 'c/abc123',
        url: 'https://lobste.rs/c/abc123',
        author: 'ada',
        text: 'We use RAG for this',
        createdAt: new Date('2026-10-13T20:00:00Z'),
      },
    ]);
  });

  it('keeps the cursor when nothing new arrives', async () => {
    const cursor = JSON.stringify({
      stories: '2026-10-13T10:00:00.000Z',
      comments: '2026-10-13T10:00:00.000Z',
    });
    const result = await createLobstersAdapter(
      site({ '/newest.json': [] }),
    ).fetchSince({ ...input, cursor });
    expect(JSON.parse(result.nextCursor ?? '')).toEqual(JSON.parse(cursor));
  });

  it('fails without progress when a later page errors', async () => {
    const fetcher = site({
      '/newest.json': [story('d1', '2026-10-13T10:00:00Z')],
    });
    const cursor = JSON.stringify({
      stories: '2026-10-01T00:00:00.000Z',
      comments: null,
    });
    await expect(
      createLobstersAdapter(fetcher).fetchSince({ ...input, cursor }),
    ).rejects.toThrow('Lobsters request failed: HTTP 404');
  });

  it('rejects a malformed cursor', async () => {
    await expect(
      createLobstersAdapter(site({})).fetchSince({
        ...input,
        cursor: '{"stories":"yesterday"}',
      }),
    ).rejects.toThrow();
  });
});
