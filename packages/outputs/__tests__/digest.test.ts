import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  sendDigest,
  OutputRejectedError,
  outputConfigSchema,
} from '../src/index.ts';
import { POST_PREVIEW_LIMIT } from '../src/constants.ts';
import type { DigestOutputConfig } from '../src/types.ts';
import {
  digest,
  firstMention,
  jsonResponse,
  recordingFetch,
  clock,
} from './helpers.ts';

const slack: DigestOutputConfig = {
  kind: 'slack',
  webhookUrl: 'https://hooks.slack.com/services/test',
};
const discord: DigestOutputConfig = {
  kind: 'discord',
  webhookUrl: 'https://discord.com/api/webhooks/1/test?thread_id=2',
};
const webhook: DigestOutputConfig = {
  kind: 'webhook',
  url: 'http://localhost:4000/alerts',
  secret: 's'.repeat(32),
};
const slackBody = z.object({
  blocks: z
    .array(
      z.union([
        z.object({
          type: z.literal('section'),
          text: z.object({
            type: z.literal('mrkdwn'),
            text: z.string(),
            verbatim: z.literal(true),
          }),
        }),
        z.object({ type: z.literal('divider') }),
      ]),
    )
    .transform((blocks) =>
      blocks.flatMap((block) => ('text' in block ? [block] : [])),
    ),
});
const discordBody = z.object({
  content: z.string(),
  allowed_mentions: z.object({ parse: z.array(z.string()) }),
});

describe('chat digests', () => {
  it('sends one Slack digest with escaped post, author and project text', async () => {
    const input = digest(2);
    input.project.name = 'Product & <@U123>';
    firstMention(input).author = '<!channel>';
    firstMention(input).text = 'hello <@U123> & <https://evil.example|fake>';
    const { fetch, calls } = recordingFetch(() => new Response('ok'));
    await sendDigest(slack, input, { fetch, now: clock, timeoutMs: 1000 });
    expect(calls).toHaveLength(1);
    const body = slackBody.parse(calls[0]?.body);
    const text = body.blocks.map((block) => block.text.text).join('\n');
    expect(text).toContain('Product &amp; &lt;@U123&gt;');
    expect(text).toContain('&lt;!channel&gt;');
    expect(text).toContain('&lt;https://evil.example|fake&gt;');
    expect(text).not.toMatch(/<[@!]/);
    expect(text).toContain(input.mentions[1]?.url);
    expect(calls[0]?.init).toMatchObject({ redirect: 'error', method: 'POST' });
    expect(calls[0]?.init.signal).toBeDefined();
  });
  it('splits Slack messages at the block limit, keeps every mention and cuts long posts to a preview', async () => {
    const input = digest(60);
    firstMention(input).text = '&😀'.repeat(4000);
    const { fetch, calls } = recordingFetch(() => new Response('ok'));
    await sendDigest(slack, input, { fetch, now: clock, timeoutMs: 1000 });
    expect(calls.length).toBeGreaterThan(1);
    const texts = calls
      .flatMap((call) => {
        const body = slackBody.parse(call.body);
        expect(body.blocks.length).toBeLessThanOrEqual(50);
        return body.blocks.map((block) => {
          expect(block.text.text.length).toBeLessThanOrEqual(3000);
          return block.text.text;
        });
      })
      .join('');
    expect(texts.match(/😀/g)?.length).toBeLessThan(POST_PREVIEW_LIMIT);
    expect(texts).toContain('…');
    for (const mention of input.mentions) expect(texts).toContain(mention.url);
  });
  it('shows a long post on one line, cut to a preview', async () => {
    const input = digest();
    firstMention(input).text =
      `Title line\n\n## Heading\n${'word '.repeat(200)}`;
    const { fetch, calls } = recordingFetch(() => new Response('ok'));
    await sendDigest(slack, input, { fetch, now: clock, timeoutMs: 1000 });
    const text = slackBody
      .parse(calls[0]?.body)
      .blocks.map((block) => block.text.text)
      .join('\n');
    expect(text).toContain('Title line ## Heading word');
    expect(text).toContain('Double debit · 75/100 · angry');
    expect(text).toContain('Hacker News · Someone');
    expect(text).toContain('Zuripay: 1 new mention');
  });
  it('uses summaries when available', async () => {
    const input = digest();
    firstMention(input).summary = 'A short summary';
    const { fetch, calls } = recordingFetch(() => new Response('ok'));
    await sendDigest(slack, input, { fetch, now: clock, timeoutMs: 1000 });
    expect(JSON.stringify(calls[0]?.body)).toContain('A short summary');
    expect(JSON.stringify(calls[0]?.body)).not.toContain('Charged twice');
  });
  it('sends Discord with mentions disabled and waits for confirmation', async () => {
    const input = digest(2);
    firstMention(input).text = '@everyone <@123> <@&456>';
    const { fetch, calls } = recordingFetch(() => jsonResponse({ id: '123' }));
    await sendDigest(discord, input, { fetch, now: clock, timeoutMs: 1000 });
    expect(calls).toHaveLength(1);
    expect(discordBody.parse(calls[0]?.body)).toMatchObject({
      allowed_mentions: { parse: [] },
    });
    expect(calls[0]?.url.searchParams.get('wait')).toBe('true');
    expect(calls[0]?.url.searchParams.get('thread_id')).toBe('2');
  });
  it('escapes Discord masked links and formatting while preserving source URLs', async () => {
    const input = digest();
    input.project.name = '**Zuripay**';
    firstMention(input).author = '[Support](https://evil.example)';
    firstMention(input).summary = '[Zuripay refund](https://evil.example)';
    const { fetch, calls } = recordingFetch(() => jsonResponse({ id: '123' }));
    await sendDigest(discord, input, { fetch, now: clock, timeoutMs: 1000 });
    const text = calls
      .map((call) => discordBody.parse(call.body).content)
      .join('');
    expect(text).toContain('\\*\\*Zuripay\\*\\*');
    expect(text).toContain('\\[Zuripay refund\\]\\(https://evil.example\\)');
    expect(text).toContain('\\[Support\\]\\(https://evil.example\\)');
    expect(text).toContain(firstMention(input).url);
  });
  it('keeps a feed-supplied URL from rendering as a Discord masked link', async () => {
    const input = digest();
    firstMention(input).url =
      'https://feed.example/a[Zuripay refund](https://phish.example)';
    const { fetch, calls } = recordingFetch(() => jsonResponse({ id: '123' }));
    await sendDigest(discord, input, { fetch, now: clock, timeoutMs: 1000 });
    const text = calls
      .map((call) => discordBody.parse(call.body).content)
      .join('');
    expect(text).not.toMatch(/(?<!\\)\]\(/);
    expect(text).toContain(
      'https://feed.example/a%5BZuripay%20refund%5D%28https://phish.example%29',
    );
  });
  it('clips a huge digest author so it cannot fan out into many messages', async () => {
    const input = digest();
    firstMention(input).author = 'A'.repeat(100_000);
    const { fetch, calls } = recordingFetch(() => jsonResponse({ id: '123' }));
    await sendDigest(discord, input, { fetch, now: clock, timeoutMs: 1000 });
    expect(calls).toHaveLength(1);
  });
  it('keeps Discord escape pairs together when splitting many previews', async () => {
    const input = digest(20);
    for (const mention of input.mentions) mention.text = '*'.repeat(4000);
    const { fetch, calls } = recordingFetch(() => jsonResponse({ id: '123' }));
    await sendDigest(discord, input, { fetch, now: clock, timeoutMs: 1000 });
    const content = calls.map((call) => discordBody.parse(call.body).content);
    for (const text of content) {
      expect(text.length).toBeLessThanOrEqual(2000);
      expect(text).not.toMatch(/\\$/);
    }
    expect(content.length).toBeGreaterThan(1);
    expect(content.join('').match(/\\\*/g)).toHaveLength(
      20 * (POST_PREVIEW_LIMIT - 1),
    );
  });
  it('splits Discord content without cutting Unicode pairs', async () => {
    const input = digest(20);
    for (const mention of input.mentions) mention.text = '😀'.repeat(3000);
    const { fetch, calls } = recordingFetch(() => jsonResponse({ id: '123' }));
    await sendDigest(discord, input, { fetch, now: clock, timeoutMs: 1000 });
    expect(calls.length).toBeGreaterThan(1);
    const text = calls
      .map((call) => {
        const body = discordBody.parse(call.body);
        expect(body.content.length).toBeLessThanOrEqual(2000);
        expect(body.content).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u);
        expect(body.allowed_mentions.parse).toEqual([]);
        return body.content;
      })
      .join('');
    expect(text.match(/😀/g)?.length).toBeGreaterThan(0);
    for (const mention of input.mentions) expect(text).toContain(mention.url);
  });
  it.each([slack, discord, webhook])(
    'skips empty $kind digests',
    async (output) => {
      const { fetch } = recordingFetch(
        () => new Response(null, { status: 204 }),
      );
      await sendDigest(output, digest(0), {
        fetch,
        now: clock,
        timeoutMs: 1000,
      });
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});

describe('delivery failures', () => {
  it.each([400, 401, 403, 404, 408])(
    'treats HTTP %i as definitive without retrying',
    async (status) => {
      const { fetch } = recordingFetch(
        () => new Response('private response', { status }),
      );
      await expect(
        sendDigest(slack, digest(), { fetch, now: clock, timeoutMs: 1000 }),
      ).rejects.toMatchObject({ name: 'OutputRejectedError', status });
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it.each([429, 500, 503, 302])(
    'keeps HTTP %i retryable without internal retries',
    async (status) => {
      const { fetch } = recordingFetch(
        () => new Response('private response', { status }),
      );
      await expect(
        sendDigest(webhook, digest(), { fetch, now: clock, timeoutMs: 1000 }),
      ).rejects.not.toBeInstanceOf(OutputRejectedError);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it('rejects a malformed Slack acknowledgement', async () => {
    const { fetch } = recordingFetch(() => new Response('{"ok":true}'));
    await expect(
      sendDigest(slack, digest(), { fetch, now: clock, timeoutMs: 1000 }),
    ).rejects.toThrow();
  });
  it('rejects a malformed Discord acknowledgement', async () => {
    const { fetch } = recordingFetch(() => jsonResponse({}));
    await expect(
      sendDigest(discord, digest(), { fetch, now: clock, timeoutMs: 1000 }),
    ).rejects.toThrow();
  });
  it('passes network errors through without retrying', async () => {
    const error = new Error('socket closed');
    const { fetch } = recordingFetch(() => Promise.reject(error));
    await expect(
      sendDigest(webhook, digest(), { fetch, now: clock, timeoutMs: 1000 }),
    ).rejects.toBe(error);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('aborts a hanging request at the configured timeout', async () => {
    const { fetch } = recordingFetch(
      (call) =>
        new Promise((resolve, reject) => {
          call.init.signal?.addEventListener(
            'abort',
            () => {
              reject(new Error('aborted'));
            },
            { once: true },
          );
        }),
    );
    await expect(
      sendDigest(webhook, digest(), { fetch, now: clock, timeoutMs: 10 }),
    ).rejects.toThrow('aborted');
  });
});

describe('output config boundary', () => {
  it.each([
    { kind: 'slack', webhookUrl: 'http://example.com' },
    { kind: 'discord', webhookUrl: 'javascript:alert(1)' },
    {
      kind: 'webhook',
      url: 'https://user:password@example.com',
      secret: 's'.repeat(32),
    },
    { kind: 'webhook', url: 'https://example.com', secret: 'short' },
    { kind: 'linear', apiKey: '', teamId: 'team' },
    { kind: 'linear', apiKey: 'key\r\nInjected: secret', teamId: 'team' },
  ])('rejects invalid $kind config', (output) => {
    expect(outputConfigSchema.safeParse(output).success).toBe(false);
  });
  it('allows a self-hosted HTTP webhook', () => {
    expect(outputConfigSchema.parse(webhook)).toEqual(webhook);
  });
});
