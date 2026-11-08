import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';

import {
  createPolicyFetch,
  MENTION_TEXT_MAX_LENGTH,
  OUTBOUND_MAX_RESPONSE_BYTES,
  refusalOutcome,
  type OutboundScope,
} from '@openlisten/core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createRssAdapter } from '../src/rss/createRssAdapter.ts';
import { rssConfigSchema } from '../src/schemas.ts';

const atom = readFileSync(
  new URL('fixtures/atom-recorded.xml', import.meta.url),
  'utf8',
);
const fetchedAt = new Date('2026-10-13T12:00:00Z');
const input = {
  config: rssConfigSchema.parse({
    url: 'https://example.com/feed.xml',
    timeoutMs: 10_000,
  }),
  cursor: null,
  keywords: ['node'],
  negativeKeywords: [],
  packs: [],
  signal: new AbortController().signal,
};

function serve(body: string, status = 200) {
  return vi
    .fn<(url: URL, init: RequestInit) => Promise<Response>>()
    .mockResolvedValue(new Response(body, { status }));
}

function rss(items: string): string {
  return `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>Feed</title>${items}</channel></rss>`;
}

const item = (title: string, extra = '') =>
  `<item><title>${title}</title><link>https://example.com/${encodeURIComponent(title)}</link>${extra}</item>`;

const clock = () => new Date('2026-10-14T12:00:00Z');

describe('RSS adapter', () => {
  it('reads a recorded Atom feed with links, authors and dates', async () => {
    const result = await createRssAdapter(
      serve(atom),
      () => fetchedAt,
    ).fetchSince({ ...input, keywords: ['Version'] });
    expect(result.mentions).toHaveLength(2);
    expect(result.mentions[0]).toMatchObject({
      sourceType: 'rss',
      url: 'https://github.com/nodejs/node/releases/tag/v26.11.1',
      externalId: 'https://github.com/nodejs/node/releases/tag/v26.11.1',
      author: 'aduh95',
      createdAt: new Date('2026-10-07T23:55:23Z'),
    });
    expect(result.nextCursor).toBe('2026-10-07T23:55:23.000Z');
  });

  it('returns only items matching a keyword', async () => {
    const feed = rss(
      item('Node release', '<pubDate>Mon, 12 Oct 2026 10:00:00 GMT</pubDate>') +
        item(
          'Deno release',
          '<pubDate>Mon, 12 Oct 2026 11:00:00 GMT</pubDate>',
        ),
    );
    const result = await createRssAdapter(
      serve(feed),
      () => fetchedAt,
    ).fetchSince(input);
    expect(result.mentions.map((mention) => mention.text)).toEqual([
      'Node release',
    ]);
    expect(result.nextCursor).toBe('2026-10-12T11:00:00.000Z');
  });

  it('skips items older than the cursor and keeps the boundary', async () => {
    const feed = rss(
      item('node old', '<pubDate>Mon, 12 Oct 2026 09:00:00 GMT</pubDate>') +
        item('node same', '<pubDate>Mon, 12 Oct 2026 10:00:00 GMT</pubDate>'),
    );
    const result = await createRssAdapter(
      serve(feed),
      () => fetchedAt,
    ).fetchSince({ ...input, cursor: '2026-10-12T10:00:00.000Z' });
    expect(result.mentions.map((mention) => mention.text)).toEqual([
      'node same',
    ]);
    expect(result.nextCursor).toBe('2026-10-12T10:00:00.000Z');
  });

  it('keeps the cursor when no item has a date', async () => {
    const result = await createRssAdapter(
      serve(rss(item('node undated'))),
      () => fetchedAt,
    ).fetchSince({ ...input, cursor: '2026-10-01T00:00:00.000Z' });
    expect(result.mentions[0]?.createdAt).toEqual(fetchedAt);
    expect(result.nextCursor).toBe('2026-10-01T00:00:00.000Z');
  });

  it('uses dc:creator and strips HTML from descriptions', async () => {
    const feed = rss(
      `<item><title>Post</title><link>https://example.com/p</link><dc:creator>ada</dc:creator><description>&lt;p&gt;We moved to &lt;b&gt;node&lt;/b&gt;&lt;/p&gt;</description></item>`,
    );
    const result = await createRssAdapter(
      serve(feed),
      () => fetchedAt,
    ).fetchSince(input);
    expect(result.mentions[0]).toMatchObject({
      author: 'ada',
      text: 'Post\n\nWe moved to node',
    });
  });

  it('skips items without a usable link', async () => {
    const feed = rss(
      '<item><title>node no link</title><guid isPermaLink="false">42</guid></item>',
    );
    const result = await createRssAdapter(
      serve(feed),
      () => fetchedAt,
    ).fetchSince(input);
    expect(result.mentions).toEqual([]);
  });

  it('skips items whose link is not http or https', async () => {
    const feed = rss(
      '<item><title>node script</title><link>javascript:alert(1)</link></item>' +
        '<item><title>node data</title><link>data:text/html,x</link></item>',
    );
    const result = await createRssAdapter(
      serve(feed),
      () => fetchedAt,
    ).fetchSince(input);
    expect(result.mentions).toEqual([]);
  });

  it('rejects responses that are not feeds', async () => {
    await expect(
      createRssAdapter(
        serve('<html><body>node</body></html>'),
        clock,
      ).fetchSince(input),
    ).rejects.toThrow('Response is not an RSS or Atom feed');
  });

  it('rejects HTTP failures', async () => {
    await expect(
      createRssAdapter(serve('', 503), clock).fetchSince(input),
    ).rejects.toThrow('Feed request failed: HTTP 503');
  });

  it('accepts only http and https feed URLs', () => {
    expect(
      rssConfigSchema.safeParse({ url: 'file:///etc/passwd', timeoutMs: 1 })
        .success,
    ).toBe(false);
    expect(
      rssConfigSchema.safeParse({ url: 'http://example.com/f', timeoutMs: 1 })
        .success,
    ).toBe(true);
  });

  it('refuses a gzip feed that decodes past the response size cap', async () => {
    const feed = gzipSync(
      Buffer.concat([
        Buffer.from(
          rss(
            '<item><title>node</title><link>https://example.com/a</link><description>',
          ),
        ),
        Buffer.alloc(OUTBOUND_MAX_RESPONSE_BYTES, 'a'),
        Buffer.from('</description></item>'),
      ]),
    );
    const server = createServer((request, response) => {
      request.resume();
      response.writeHead(200, {
        'content-type': 'application/rss+xml',
        'content-encoding': 'gzip',
        'content-length': String(feed.byteLength),
      });
      response.end(feed);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = z.object({ port: z.number() }).parse(server.address());
    const scope: OutboundScope = {
      kind: 'workspace',
      workspaceId: '11111111-1111-4111-8111-111111111111',
    };
    const policyFetch = createPolicyFetch({
      scope,
      purpose: 'public-read',
      loadPolicy: () =>
        Promise.resolve({
          generation: 1,
          exceptions: [
            {
              scope,
              scheme: 'http',
              host: '127.0.0.1',
              port,
              address: '127.0.0.1',
            },
          ],
        }),
    });
    const error: unknown = await createRssAdapter(policyFetch, clock)
      .fetchSince({
        ...input,
        config: {
          url: `http://127.0.0.1:${String(port)}/feed`,
          timeoutMs: 10_000,
        },
      })
      .catch((reason: unknown) => reason);
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    expect(refusalOutcome(error)).toBe('refused-size');
  });

  it('truncates an over-long item to the maximum mention length', async () => {
    const feed = rss(
      item(
        'node release',
        `<description>${'a'.repeat(MENTION_TEXT_MAX_LENGTH)}</description>`,
      ),
    );
    const result = await createRssAdapter(serve(feed), clock).fetchSince(input);
    expect(result.mentions).toHaveLength(1);
    expect(result.mentions[0]?.text).toHaveLength(MENTION_TEXT_MAX_LENGTH);
  });

  it('rejects a malformed cursor', async () => {
    await expect(
      createRssAdapter(serve(rss('')), clock).fetchSince({
        ...input,
        cursor: 'yesterday',
      }),
    ).rejects.toThrow();
  });
});
