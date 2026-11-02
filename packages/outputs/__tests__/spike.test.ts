import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  POST_PREVIEW_LIMIT,
  AUTHOR_DISPLAY_LIMIT,
  SLACK_BLOCK_LIMIT,
  SLACK_SECTION_LIMIT,
  DISCORD_CONTENT_LIMIT,
  MILLISECONDS_PER_SECOND,
} from '../src/constants.ts';
import {
  OutputRejectedError,
  sendSpikeAlert,
  spikeAlertSchema,
  verifyWebhook,
} from '../src/index.ts';
import { spikePostPreview } from '../src/spike/spikePostPreview.ts';
import { spikeSections } from '../src/spike/spikeSections.ts';
import type { DigestOutputConfig, SpikeAlert } from '../src/types.ts';
import {
  jsonResponse,
  recordingFetch,
  spikeAlert as alert,
  spikePost as post,
  clock,
} from './helpers.ts';

const slack: DigestOutputConfig = {
  kind: 'slack',
  webhookUrl: 'https://hooks.slack.com/services/fake',
};
const discord: DigestOutputConfig = {
  kind: 'discord',
  webhookUrl: 'https://discord.com/api/webhooks/1/fake?thread_id=3',
};
const webhook: DigestOutputConfig = {
  kind: 'webhook',
  url: 'http://localhost:4000/spikes',
  secret: 'fake-secret-'.repeat(4),
};
const slackBody = z.object({
  blocks: z
    .array(
      z.union([
        z.object({
          text: z.object({ text: z.string(), verbatim: z.literal(true) }),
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

function responseFor(output: DigestOutputConfig): Response {
  return output.kind === 'slack'
    ? new Response('ok')
    : jsonResponse({ id: '123' });
}
function chatText(output: DigestOutputConfig, body: unknown): string {
  return output.kind === 'slack'
    ? slackBody
        .parse(body)
        .blocks.map((block) => block.text.text)
        .join('\n')
    : discordBody.parse(body).content;
}

describe('spike preview decisions', () => {
  it('prefers the summary and falls back only when it is null', () => {
    expect(spikePostPreview({ ...post(), summary: 'SUMMARY_TEXT' })).toBe(
      'SUMMARY_TEXT',
    );
    expect(spikePostPreview(post())).toBe(post().text);
    expect(spikePostPreview({ ...post(), summary: '' })).toBe('');
  });
  it.each(['text', 'summary'] as const)(
    'caps long %s without cutting a Unicode pair',
    (field) => {
      const text = 'a'.repeat(POST_PREVIEW_LIMIT - 2) + '😀' + 'TRAILER';
      const input = { ...post(), [field]: text };
      const preview = spikePostPreview(input);
      expect(preview.length).toBeLessThanOrEqual(POST_PREVIEW_LIMIT);
      expect(preview).not.toContain('TRAILER');
      expect(preview.endsWith('…')).toBe(true);
      expect(preview).not.toMatch(/[\uD800-\uDBFF]…$/u);
      expect(input[field]).toBe(text);
    },
  );
  it('does not truncate a preview exactly at its cap', () => {
    const text = 'a'.repeat(POST_PREVIEW_LIMIT);
    expect(spikePostPreview({ ...post(), text })).toBe(text);
  });
});

describe('spike chat delivery', () => {
  it.each([slack, discord])(
    'includes event data and selected summary for $kind',
    async (output) => {
      const input = alert();
      input.topPosts = [{ ...post(), summary: 'SELECTED SUMMARY' }];
      const { fetch, calls } = recordingFetch(() => responseFor(output));
      await sendSpikeAlert(output, input, {
        fetch,
        now: clock,
        timeoutMs: MILLISECONDS_PER_SECOND,
      });
      expect(calls).toHaveLength(1);
      const text = chatText(output, calls[0]?.body);
      expect(text).toContain(String(input.mentions));
      expect(text).toContain(String(input.authors));
      expect(text).toContain(String(input.weightedCount));
      expect(text).toContain('SELECTED SUMMARY');
      expect(text).not.toContain(post().text);
      expect(text).toContain(post().url);
    },
  );
  it('includes surge costs when granted or skipped, and omits them with no X source', () => {
    const input = alert();
    const heading = (value: SpikeAlert) => {
      const [first] = spikeSections(value);
      if (first === undefined) throw new Error('no heading');
      return first.text;
    };
    const granted = heading(input);
    const skipped = heading({
      ...input,
      surge: {
        requestedHours: 3,
        grantedHours: 0,
        until: null,
        projectedCostUsd: 1.2,
        remainingBudgetUsd: 3.4,
      },
    });
    const absent = heading({ ...input, surge: null });
    for (const text of [granted, skipped]) {
      expect(text).toContain(String(input.surge?.projectedCostUsd));
      expect(text).toContain(String(input.surge?.remainingBudgetUsd));
    }
    expect(skipped).not.toBe(granted);
    expect(absent).not.toMatch(/\$\d/);
  });
  it.each([slack, discord])(
    'rounds fractions for $kind display without changing data',
    async (output) => {
      const input = alert();
      input.baselinePerWindow = 1 / 12;
      input.surge = {
        requestedHours: 3,
        grantedHours: 5 / 3,
        until: new Date('2026-10-14T02:40:00Z'),
        projectedCostUsd: 1.2,
        remainingBudgetUsd: 3.4,
      };
      const { fetch, calls } = recordingFetch(() => responseFor(output));
      await sendSpikeAlert(output, input, {
        fetch,
        now: clock,
        timeoutMs: MILLISECONDS_PER_SECOND,
      });
      const text = calls.map((call) => chatText(output, call.body)).join('');
      expect(text).toMatch(/(?:^|[^\d])0\.1(?:$|[^\d])/);
      expect(text).toMatch(/(?:^|[^\d])1\.7(?:$|[^\d])/);
      expect(text).not.toContain(String(1 / 12));
      expect(text).not.toContain(String(5 / 3));
      expect(input.baselinePerWindow).toBe(1 / 12);
      expect(input.surge.grantedHours).toBe(5 / 3);
    },
  );
  it('sends the event without post links when none were selected', async () => {
    const input = { ...alert(), topPosts: [] };
    const { fetch, calls } = recordingFetch(() => new Response('ok'));
    await sendSpikeAlert(slack, input, {
      fetch,
      now: clock,
      timeoutMs: MILLISECONDS_PER_SECOND,
    });
    expect(calls).toHaveLength(1);
    expect(slackBody.parse(calls[0]?.body).blocks).toHaveLength(1);
    expect(spikeSections(input)).toHaveLength(1);
  });
  it('renders nullable metadata without leaking null or undefined', () => {
    const input = alert();
    input.topPosts = [
      {
        ...post(),
        label: null,
        relevance: null,
        author: null,
        foundersTagged: [],
      },
    ];
    const last = spikeSections(input).at(-1);
    if (last === undefined) throw new Error('no post section');
    const section = last.text;
    expect(section).not.toMatch(/\b(?:null|undefined)\b/);
    expect(section).toContain(post().text);
    expect(
      spikeSections({
        ...input,
        topPosts: [{ ...post(), label: 'CUSTOM_LABEL' }],
      }).at(-1)?.text,
    ).toContain('CUSTOM_LABEL');
  });
  it('escapes Slack fields and prevents URL markup injection', async () => {
    const input = alert();
    input.project.name = 'Zuripay & <@U123>';
    input.topPosts = [
      {
        ...post(),
        author: '<!channel>',
        text: '<@U123> & refund',
        foundersTagged: ['<!everyone>'],
        url: 'https://example.com/x|fake> <!channel>',
      },
    ];
    const { fetch, calls } = recordingFetch(() => new Response('ok'));
    await sendSpikeAlert(slack, input, {
      fetch,
      now: clock,
      timeoutMs: MILLISECONDS_PER_SECOND,
    });
    const text = chatText(slack, calls[0]?.body);
    expect(text).toContain('Zuripay &amp; &lt;@U123&gt;');
    expect(text).toContain('&lt;!channel&gt;');
    expect(text).not.toMatch(/<[@!]/);
    expect(text).toContain('%7Cfake%3E');
  });
  it('escapes Discord text and feed URLs while suppressing all mentions', async () => {
    const input = alert();
    input.project.name = '**Zuripay**';
    input.topPosts = [
      {
        ...post(),
        author: '[Support](https://evil.example)',
        summary: '[Refund](https://evil.example) @everyone',
        url: 'http://[2001:db8::1]/p[Refund](https://evil.example)',
        foundersTagged: ['everyone'],
      },
    ];
    const { fetch, calls } = recordingFetch(() => jsonResponse({ id: '123' }));
    await sendSpikeAlert(discord, input, {
      fetch,
      now: clock,
      timeoutMs: MILLISECONDS_PER_SECOND,
    });
    const body = discordBody.parse(calls[0]?.body);
    expect(body.content).toContain('\\*\\*Zuripay\\*\\*');
    expect(body.content).toContain('\\[Support\\]\\(https://evil.example\\)');
    expect(body.content).toContain('\\[Refund\\]\\(https://evil.example\\)');
    expect(body.content).toContain(
      'http://[2001:db8::1]/p%5BRefund%5D%28https://evil.example%29',
    );
    expect(body.allowed_mentions.parse).toEqual([]);
    expect(calls[0]?.url.searchParams.get('wait')).toBe('true');
    expect(calls[0]?.url.searchParams.get('thread_id')).toBe('3');
  });
  it.each([slack, discord])(
    'caps huge RSS text instead of fanning out in $kind',
    async (output) => {
      const input = alert();
      input.topPosts = [
        { ...post(), sourceType: 'rss', text: 'Ж'.repeat(100000) },
      ];
      const { fetch, calls } = recordingFetch(() => responseFor(output));
      await sendSpikeAlert(output, input, {
        fetch,
        now: clock,
        timeoutMs: MILLISECONDS_PER_SECOND,
      });
      expect(calls).toHaveLength(1);
      const text = chatText(output, calls[0]?.body);
      expect(text.match(/Ж/g)?.length).toBeLessThanOrEqual(POST_PREVIEW_LIMIT);
      expect(text).not.toContain('Ж'.repeat(POST_PREVIEW_LIMIT + 1));
    },
  );
  it('splits Slack metadata within platform limits without losing escape units', async () => {
    const input = alert();
    input.project.name = '&😀'.repeat(25000);
    const { fetch, calls } = recordingFetch(() => new Response('ok'));
    await sendSpikeAlert(slack, input, {
      fetch,
      now: clock,
      timeoutMs: MILLISECONDS_PER_SECOND,
    });
    expect(calls.length).toBeGreaterThan(1);
    const text = calls
      .flatMap((call) => {
        const { blocks } = slackBody.parse(call.body);
        expect(blocks.length).toBeLessThanOrEqual(SLACK_BLOCK_LIMIT);
        return blocks.map((block) => {
          expect(block.text.text.length).toBeLessThanOrEqual(
            SLACK_SECTION_LIMIT,
          );
          return block.text.text;
        });
      })
      .join('');
    expect(text.match(/&amp;/g)).toHaveLength(25000);
    expect(text.match(/😀/g)).toHaveLength(25000);
  });
  it('splits Discord metadata without cutting escapes or Unicode pairs', async () => {
    const input = alert();
    input.project.name = '*😀'.repeat(3000);
    const { fetch, calls } = recordingFetch(() => jsonResponse({ id: '123' }));
    await sendSpikeAlert(discord, input, {
      fetch,
      now: clock,
      timeoutMs: MILLISECONDS_PER_SECOND,
    });
    expect(calls.length).toBeGreaterThan(1);
    const text = calls
      .map((call) => {
        const body = discordBody.parse(call.body);
        expect(body.content.length).toBeLessThanOrEqual(DISCORD_CONTENT_LIMIT);
        expect(body.content).not.toMatch(
          /\\$|^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u,
        );
        expect(body.allowed_mentions.parse).toEqual([]);
        return body.content;
      })
      .join('');
    expect(text.match(/\\\*/g)).toHaveLength(3000);
    expect(text.match(/😀/g)).toHaveLength(3000);
  });
});

describe('signed spike events', () => {
  it('signs the raw event with summary, author count, fractions and uncapped text', async () => {
    const input = alert();
    input.baselinePerWindow = 1 / 12;
    input.topPosts = [
      { ...post(), text: 'Ж'.repeat(100000), summary: 'S'.repeat(1000) },
    ];
    input.surge = {
      requestedHours: 3,
      grantedHours: 5 / 3,
      until: new Date('2026-10-14T02:40:00Z'),
      projectedCostUsd: 1.2,
      remainingBudgetUsd: 3.4,
    };
    const now = new Date('2026-10-14T01:01:00.123Z');
    const { fetch, calls } = recordingFetch(
      () => new Response(null, { status: 204 }),
    );
    await sendSpikeAlert(webhook, input, {
      fetch,
      timeoutMs: MILLISECONDS_PER_SECOND,
      now: () => now,
    });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    if (call === undefined) throw new Error('no request');
    const headers = new Headers(call.init.headers);
    const timestamp = z.string().parse(headers.get('X-Openlisten-Timestamp'));
    const signature = z.string().parse(headers.get('X-Openlisten-Signature'));
    expect(timestamp).toBe(
      String(Math.floor(now.getTime() / MILLISECONDS_PER_SECOND)),
    );
    expect(
      verifyWebhook(
        webhook.secret,
        timestamp,
        z.string().parse(call.init.body),
        signature,
      ),
    ).toBe(true);
    expect(call.body.type).toBe('spike');
    expect(spikeAlertSchema.parse(call.body)).toEqual(input);
    expect(JSON.stringify(call.body)).not.toContain(webhook.secret);
    expect(call.init.redirect).toBe('error');
    expect(call.init.signal).toBeDefined();
  });
  it('preserves nullable event data', async () => {
    const input = alert();
    input.surge = null;
    input.topPosts = [
      {
        ...post(),
        author: null,
        summary: null,
        label: null,
        relevance: null,
        foundersTagged: [],
      },
    ];
    const { fetch, calls } = recordingFetch(
      () => new Response(null, { status: 204 }),
    );
    await sendSpikeAlert(webhook, input, {
      fetch,
      now: clock,
      timeoutMs: MILLISECONDS_PER_SECOND,
    });
    expect(spikeAlertSchema.parse(calls[0]?.body)).toEqual(input);
  });
});

describe('spike delivery failures', () => {
  it.each([slack, discord, webhook])(
    'preserves definitive $kind rejection without retrying',
    async (output) => {
      const { fetch } = recordingFetch(
        () => new Response('private response', { status: 403 }),
      );
      await expect(
        sendSpikeAlert(output, alert(), {
          fetch,
          now: clock,
          timeoutMs: MILLISECONDS_PER_SECOND,
        }),
      ).rejects.toMatchObject({ name: 'OutputRejectedError', status: 403 });
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it.each([slack, discord])(
    'clips oversized authors for $kind',
    async (output) => {
      const input = alert();
      input.topPosts = [{ ...post(), author: '😀'.repeat(100000) }];
      const { fetch, calls } = recordingFetch(() => responseFor(output));
      await sendSpikeAlert(output, input, {
        fetch,
        now: clock,
        timeoutMs: MILLISECONDS_PER_SECOND,
      });
      expect(calls).toHaveLength(1);
      const text = chatText(output, calls[0]?.body);
      expect(text).not.toContain('😀'.repeat(AUTHOR_DISPLAY_LIMIT));
      expect(text).toContain(
        '😀'.repeat(Math.floor((AUTHOR_DISPLAY_LIMIT - 1) / 2)),
      );
    },
  );

  it.each([429, 503])('keeps HTTP %i retryable', async (status) => {
    const { fetch } = recordingFetch(
      () => new Response('private response', { status }),
    );
    await expect(
      sendSpikeAlert(webhook, alert(), {
        fetch,
        now: clock,
        timeoutMs: MILLISECONDS_PER_SECOND,
      }),
    ).rejects.not.toBeInstanceOf(OutputRejectedError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('stops after a failed message part', async () => {
    const input = alert();
    input.project.name = 'a'.repeat(8000);
    const { fetch } = recordingFetch((call, index) =>
      index === 1
        ? new Response('private', { status: 503 })
        : jsonResponse({ id: '123' }),
    );
    await expect(
      sendSpikeAlert(discord, input, {
        fetch,
        now: clock,
        timeoutMs: MILLISECONDS_PER_SECOND,
      }),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('passes network errors through without attaching event data', async () => {
    const error = new Error('socket closed');
    const { fetch } = recordingFetch(() => Promise.reject(error));
    await expect(
      sendSpikeAlert(webhook, alert(), {
        fetch,
        now: clock,
        timeoutMs: MILLISECONDS_PER_SECOND,
      }),
    ).rejects.toBe(error);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
