import type { SMTPTransportOptions } from 'nodemailer/lib/smtp-transport';

import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  AUTHOR_DISPLAY_LIMIT,
  DISCORD_CONTENT_LIMIT,
  MILLISECONDS_PER_SECOND,
  SLACK_BLOCK_LIMIT,
  SLACK_SECTION_LIMIT,
  POST_PREVIEW_LIMIT,
} from '../src/constants.ts';
import {
  briefSchema,
  briefText,
  OutputRejectedError,
  sendBrief,
  sendBriefEmail,
  verifyWebhook,
} from '../src/index.ts';
import type {
  Brief,
  EmailMessage,
  DigestOutputConfig,
  SmtpConfig,
  SmtpNetwork,
  EmailTransport,
} from '../src/types.ts';
import {
  digest,
  firstMention,
  jsonResponse,
  recordingFetch,
  clock,
} from './helpers.ts';

const nodemailerMock = vi.hoisted(() => ({
  createTransport: vi.fn<(options: SMTPTransportOptions) => EmailTransport>(),
}));
vi.mock('nodemailer', () => nodemailerMock);
const socketMock = vi.hoisted(() => ({
  connect: vi.fn(),
  destroy: vi.fn(),
  once: vi.fn<(event: string, listener: (error?: Error) => void) => unknown>(),
  removeListener: vi.fn(),
  setTimeout: vi.fn(),
}));
vi.mock('node:net', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:net')>()),
  Socket: class {
    readonly connect = socketMock.connect;
    readonly destroy = socketMock.destroy;
    readonly once = socketMock.once;
    readonly removeListener = socketMock.removeListener;
    readonly setTimeout = socketMock.setTimeout;
  },
}));

const slack: DigestOutputConfig = {
  kind: 'slack',
  webhookUrl: 'https://hooks.slack.com/services/fake',
};
const discord: DigestOutputConfig = {
  kind: 'discord',
  webhookUrl: 'https://discord.com/api/webhooks/1/fake',
};
const webhook: DigestOutputConfig = {
  kind: 'webhook',
  url: 'http://localhost/brief',
  secret: 'fake-secret-'.repeat(4),
};
const smtp: SmtpConfig = {
  host: 'smtp.example.com',
  port: 587,
  user: 'private-user',
  password: 'private-password',
  from: 'listen@example.com',
  to: ['admin@example.com'],
};
const timeoutMs = MILLISECONDS_PER_SECOND;
const SETTLE_TICKS = 20;
const network: SmtpNetwork = {
  scope: {
    kind: 'workspace',
    workspaceId: '00000000-0000-4000-8000-0000000000bb',
  },
  loadPolicy: () => Promise.resolve({ generation: 1, exceptions: [] }),
  resolve: () => Promise.resolve([{ address: '1.1.1.1', family: 4 }]),
};
const slackBody = z.object({
  blocks: z
    .array(
      z.union([
        z.object({ text: z.object({ text: z.string() }) }),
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

function brief(): Brief {
  const input = digest();
  const mention = firstMention(input);
  return {
    project: input.project,
    date: '2026-10-14',
    periodStart: new Date('2026-10-13T08:00:00Z'),
    periodEnd: new Date('2026-10-14T08:00:00Z'),
    mentionsSeen: 12,
    relevantCount: 4,
    overview: 'OVERVIEW DATA',
    groups: [
      { label: 'double_debit', summary: 'GROUP DATA', mentions: [mention] },
    ],
    actions: [{ mention, reason: 'ACTION DATA' }],
    quiet: false,
    pileOns: [],
    overflow: [],
    feedUrl: null,
  };
}
function transport() {
  return {
    sendMail: vi
      .fn<(message: EmailMessage) => Promise<unknown>>()
      .mockResolvedValue({ rejected: [] }),
    close: vi.fn(),
  };
}
function text(output: DigestOutputConfig, body: unknown): string {
  return output.kind === 'slack'
    ? slackBody
        .parse(body)
        .blocks.map((block) => block.text.text)
        .join('\n')
    : discordBody.parse(body).content;
}
function response(output: DigestOutputConfig): Response {
  return output.kind === 'slack'
    ? new Response('ok')
    : jsonResponse({ id: '123' });
}

describe('brief storage boundary', () => {
  it('round trips dates and nullable content', () => {
    const input = brief();
    input.overview = null;
    input.actions[0] = { mention: firstMention(digest()), reason: null };
    expect(briefSchema.parse(JSON.parse(JSON.stringify(input)))).toEqual(input);
  });
  it.each([
    { date: '2026-02-30' },
    { mentionsSeen: -1 },
    { relevantCount: 0.5 },
    { periodEnd: '2026-10-12T00:00:00Z' },
    { actions: Array.from({ length: 4 }, () => brief().actions[0]) },
    {
      groups: [
        {
          label: 'bug',
          summary: null,
          mentions: [{ ...firstMention(digest()), url: 'javascript:alert(1)' }],
        },
      ],
    },
    {
      actions: [
        {
          mention: { ...firstMention(digest()), relevance: 101 },
          reason: null,
        },
      ],
    },
  ])('rejects malformed stored fields %j', (fields) => {
    expect(briefSchema.safeParse({ ...brief(), ...fields }).success).toBe(
      false,
    );
  });
});

describe('brief rendering and delivery', () => {
  it('places actions before the overview and groups, selecting summaries', () => {
    const input = brief();
    const mention = firstMention(digest());
    mention.summary = 'SELECTED SUMMARY';
    mention.text = 'RAW DATA NOT SELECTED';
    input.groups[0] = {
      label: 'GROUP LABEL',
      summary: 'GROUP DATA',
      mentions: [mention],
    };
    input.actions = [{ mention, reason: 'ACTION DATA' }];
    const rendered = briefText(input);
    expect(rendered.indexOf('ACTION DATA')).toBeLessThan(
      rendered.indexOf('OVERVIEW DATA'),
    );
    expect(rendered.indexOf('OVERVIEW DATA')).toBeLessThan(
      rendered.indexOf('GROUP LABEL'),
    );
    expect(rendered).toContain('SELECTED SUMMARY');
    expect(rendered).not.toContain(mention.text);
    expect(rendered).toContain(mention.url);
    expect(rendered).toContain(String(input.mentionsSeen));
    expect(rendered).toContain(String(input.relevantCount));
  });
  it.each([false, true])(
    'lists pile-ons right after the heading when quiet is %s',
    (quiet) => {
      const input = brief();
      input.quiet = quiet;
      const pileOn = {
        detectedAt: new Date('2026-10-14T05:00:00Z'),
        windowMinutes: 45,
        mentions: 31,
        authors: 27,
        founderTags: 0,
      };
      input.pileOns = [pileOn, { ...pileOn, founderTags: 3 }];
      const rendered = briefText(input);
      const first = rendered.indexOf('31 mentions from 27 people in 45');
      expect(first).toBeGreaterThan(rendered.indexOf(input.date));
      expect(rendered.indexOf('31 mentions', first + 1)).toBeGreaterThan(first);
      expect(rendered.match(/3 tagging founders/gu)).toHaveLength(1);
      if (!quiet) expect(first).toBeLessThan(rendered.indexOf('ACTION DATA'));
    },
  );
  it.each([slack, discord])(
    'escapes untrusted fields for $kind',
    async (output) => {
      const input = brief();
      const mention = firstMention(digest());
      mention.author = '<@123> *person* &';
      mention.summary = '<script> & **summary**';
      mention.url = 'https://[::1]/p[link](x)?a=1&b=2';
      input.project.name = '<@456> & *project*';
      input.groups = [
        { label: '*bug*', summary: '<@789>', mentions: [mention] },
      ];
      input.actions = [];
      const { fetch, calls } = recordingFetch(() => response(output));
      await sendBrief(output, input, { fetch, now: clock, timeoutMs });
      const rendered = calls.map((call) => text(output, call.body)).join('\n');
      expect(rendered).not.toContain('<@123>');
      expect(rendered).not.toContain('<@456>');
      expect(rendered).toContain('https://[::1]/p%5Blink%5D%28x%29');
      if (output.kind === 'slack') expect(rendered).toContain('&lt;script&gt;');
      else {
        expect(rendered).toContain('\\*\\*summary\\*\\*');
        for (const call of calls)
          expect(discordBody.parse(call.body).allowed_mentions.parse).toEqual(
            [],
          );
      }
    },
  );
  it.each([slack, discord])(
    'clips author and post without message fanout for $kind',
    async (output) => {
      const input = brief();
      const mention = {
        ...firstMention(digest()),
        author: '😀'.repeat(100_000),
        text: 'Ж'.repeat(100_000),
      };
      input.groups = [{ label: 'bug', summary: null, mentions: [mention] }];
      input.actions = [];
      const { fetch, calls } = recordingFetch(() => response(output));
      await sendBrief(output, input, { fetch, now: clock, timeoutMs });
      expect(calls).toHaveLength(1);
      const rendered = text(output, calls[0]?.body);
      expect(rendered).toContain('Ж'.repeat(POST_PREVIEW_LIMIT - 1));
      expect(rendered).not.toContain('Ж'.repeat(POST_PREVIEW_LIMIT));
      expect(rendered).not.toContain('😀'.repeat(AUTHOR_DISPLAY_LIMIT));
      expect(rendered).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
    },
  );
  it.each([slack, discord])(
    'keeps a quiet day to one short message for $kind',
    async (output) => {
      const input = brief();
      input.quiet = true;
      input.project.name = '😀'.repeat(100_000);
      const { fetch, calls } = recordingFetch(() => response(output));
      await sendBrief(output, input, { fetch, now: clock, timeoutMs });
      expect(calls).toHaveLength(1);
      const rendered = text(output, calls[0]?.body);
      expect(rendered).toContain(String(input.mentionsSeen));
      expect(rendered).not.toContain('OVERVIEW DATA');
      expect(rendered).not.toContain('ACTION DATA');
      expect(rendered).not.toContain(firstMention(digest()).url);
    },
  );
  it.each([slack, discord])(
    'splits content within platform limits for $kind',
    async (output) => {
      const input = brief();
      input.overview = '&😀'.repeat(25_000);
      const { fetch, calls } = recordingFetch(() => response(output));
      await sendBrief(output, input, { fetch, now: clock, timeoutMs });
      for (const call of calls) {
        if (output.kind === 'slack') {
          const { blocks } = slackBody.parse(call.body);
          expect(blocks.length).toBeLessThanOrEqual(SLACK_BLOCK_LIMIT);
          for (const block of blocks)
            expect(block.text.text.length).toBeLessThanOrEqual(
              SLACK_SECTION_LIMIT,
            );
        } else
          expect(
            discordBody.parse(call.body).content.length,
          ).toBeLessThanOrEqual(DISCORD_CONTENT_LIMIT);
      }
    },
  );
  it('signs the complete brief with a distinct webhook type', async () => {
    const input = brief();
    input.overview = null;
    const now = new Date('2026-10-14T08:01:00Z');
    const { fetch, calls } = recordingFetch(() => new Response('ok'));
    await sendBrief(webhook, input, { fetch, timeoutMs, now: () => now });
    const [call] = calls;
    if (call === undefined) throw new Error('no request');
    const headers = new Headers(call.init.headers);
    expect(call.body).toEqual(
      JSON.parse(
        JSON.stringify({ ...input, type: 'brief', sentAt: now.toISOString() }),
      ),
    );
    expect(
      verifyWebhook(
        webhook.secret,
        headers.get('X-Openlisten-Timestamp') ?? '',
        z.string().parse(call.init.body),
        headers.get('X-Openlisten-Signature') ?? '',
      ),
    ).toBe(true);
  });
  it.each([400, 429, 503])(
    'preserves HTTP failure classification %i',
    async (status) => {
      const { fetch } = recordingFetch(
        () => new Response('private data', { status }),
      );
      const result = sendBrief(webhook, brief(), {
        fetch,
        now: clock,
        timeoutMs,
      });
      if (status === 400)
        await expect(result).rejects.toBeInstanceOf(OutputRejectedError);
      else await expect(result).rejects.not.toBeInstanceOf(OutputRejectedError);
    },
  );
});

describe('SMTP brief', () => {
  it.each([true, false])(
    'configures nodemailer securely with auth=%s',
    async (auth) => {
      const fake = transport();
      nodemailerMock.createTransport.mockReturnValue(fake);
      await sendBriefEmail(
        {
          ...smtp,
          user: auth ? smtp.user : undefined,
          password: auth ? smtp.password : undefined,
        },
        brief(),
        { timeoutMs, network },
      );
      expect(nodemailerMock.createTransport).toHaveBeenLastCalledWith(
        expect.objectContaining({
          host: smtp.host,
          port: smtp.port,
          secure: false,
          connectionTimeout: timeoutMs,
          socketTimeout: timeoutMs,
          greetingTimeout: timeoutMs,
          dnsTimeout: timeoutMs,
          disableFileAccess: true,
          disableUrlAccess: true,
          auth: auth ? { user: smtp.user, pass: smtp.password } : undefined,
          requireTLS: true,
        }),
      );
      expect(
        nodemailerMock.createTransport.mock.calls.at(-1)?.[0].tls,
      ).toMatchObject({ rejectUnauthorized: true, servername: smtp.host });
      expect(fake.sendMail).toHaveBeenCalledOnce();
      expect(fake.close).toHaveBeenCalledOnce();
    },
  );
  it('sanitises transport creation failures', async () => {
    nodemailerMock.createTransport.mockImplementationOnce(() => {
      throw new Error('private-password private-user');
    });
    await expect(
      sendBriefEmail(smtp, brief(), { timeoutMs, network }),
    ).rejects.not.toThrow('private-password');
  });
  it.each([
    { name: 'a pile-on', pileOns: 1, quietClaim: false },
    { name: 'nothing', pileOns: 0, quietClaim: true },
  ])(
    'claims a quiet day in text and HTML only when it had $name',
    async ({ pileOns, quietClaim }) => {
      const input = brief();
      input.quiet = true;
      input.pileOns = Array.from({ length: pileOns }, () => ({
        detectedAt: new Date('2026-10-14T05:00:00Z'),
        windowMinutes: 45,
        mentions: 31,
        authors: 27,
        founderTags: 0,
      }));
      const fake = transport();
      await sendBriefEmail(smtp, input, {
        transport: fake,
        timeoutMs,
        network,
      });
      const message = fake.sendMail.mock.calls[0]?.[0];
      if (message === undefined) throw new Error('no email');
      for (const body of [message.text, message.html])
        expect(body.includes('Quiet day')).toBe(quietClaim);
    },
  );
  it('uses briefText and escapes HTML fields and normalised links', async () => {
    const input = brief();
    input.project.name = '<img src=x onerror="bad">\r\nBcc: fake@example.com';
    input.overview = '<script>alert("bad")</script> &';
    const mention = {
      ...firstMention(digest()),
      author: '<b>author</b>',
      summary: '<img src=x>',
      url: 'https://user:pass@[::1]/p[link](x)?a=1&b="hi"',
    };
    input.actions = [{ mention, reason: '<iframe>' }];
    input.groups = [
      { label: '<label>', summary: '<group>', mentions: [mention] },
    ];
    const fake = transport();
    await sendBriefEmail(smtp, input, { transport: fake, timeoutMs, network });
    const message = fake.sendMail.mock.calls[0]?.[0];
    if (message === undefined) throw new Error('no email');
    expect(message.text).toBe(briefText(input));
    expect(message.html).not.toMatch(
      /<(?:img|script|b|iframe|label|group)[ >]/,
    );
    expect(message.html).toContain('&lt;script&gt;');
    expect(message.html).toContain(
      'https://[::1]/p%5Blink%5D%28x%29?a=1&amp;b=%22hi%22',
    );
    expect(message.html).not.toContain('user:pass');
    expect(message.subject).not.toMatch(/[\r\n]/);
    expect(message.to).toEqual(smtp.to);
    expect(message.disableFileAccess).toBe(true);
    expect(message.disableUrlAccess).toBe(true);
    expect(fake.close).toHaveBeenCalledOnce();
  });
  it.each([
    { code: 'EAUTH', responseCode: 535 },
    { code: 'EAUTH' },
    { code: 'EENVELOPE', responseCode: 550 },
  ])('marks permanent SMTP failures definitive %j', async (metadata) => {
    const fake = transport();
    fake.sendMail.mockRejectedValue(
      Object.assign(new Error('private-password private-user'), metadata, {
        response: 'private-password',
      }),
    );
    const result = sendBriefEmail(smtp, brief(), {
      transport: fake,
      timeoutMs,
      network,
    });
    await expect(result).rejects.toBeInstanceOf(OutputRejectedError);
    await expect(result).rejects.toMatchObject({ cause: null });
    await expect(result).rejects.not.toThrow('private-password');
    expect(fake.close).toHaveBeenCalledOnce();
  });
  it.each([
    { code: 'EAUTH', responseCode: 454 },
    { code: 'ESOCKET' },
    { responseCode: 421 },
    { code: 'private-password' },
  ])(
    'keeps temporary failures retryable without secrets %j',
    async (metadata) => {
      const fake = transport();
      fake.sendMail.mockRejectedValue(
        Object.assign(new Error('private-password'), metadata),
      );
      const result = sendBriefEmail(smtp, brief(), {
        transport: fake,
        timeoutMs,
        network,
      });
      await expect(result).rejects.not.toBeInstanceOf(OutputRejectedError);
      await expect(result).rejects.not.toThrow('private-password');
      await expect(result).rejects.not.toHaveProperty('cause');
      expect(fake.close).toHaveBeenCalledOnce();
    },
  );
  it('does not record partial recipient acceptance as full success', async () => {
    const fake = transport();
    fake.sendMail.mockResolvedValue({ rejected: ['private@example.com'] });
    await expect(
      sendBriefEmail(smtp, brief(), { transport: fake, timeoutMs, network }),
    ).rejects.toBeInstanceOf(OutputRejectedError);
    expect(fake.close).toHaveBeenCalledOnce();
  });
  it('destroys the active production socket at the total deadline', async () => {
    vi.useFakeTimers();
    try {
      socketMock.destroy.mockClear();
      socketMock.once.mockClear();
      const fake = transport();
      fake.sendMail.mockImplementation(async () => {
        const options = nodemailerMock.createTransport.mock.calls.at(-1)?.[0];
        if (options?.getSocket === undefined) throw new Error('no socket hook');
        options.getSocket({}, vi.fn());
        for (let tick = 0; tick < SETTLE_TICKS; tick += 1)
          await Promise.resolve();
        const connectListener = socketMock.once.mock.calls.find(
          ([event]) => event === 'connect',
        );
        if (connectListener === undefined)
          throw new Error('no connect listener');
        connectListener[1]();
        return new Promise(() => undefined);
      });
      nodemailerMock.createTransport.mockReturnValue(fake);
      const result = sendBriefEmail(smtp, brief(), { timeoutMs, network });
      const assertion =
        expect(result).rejects.not.toBeInstanceOf(OutputRejectedError);
      await vi.advanceTimersByTimeAsync(timeoutMs);
      await assertion;
      expect(socketMock.destroy).toHaveBeenCalledOnce();
      expect(fake.close).toHaveBeenCalledOnce();
      const options = nodemailerMock.createTransport.mock.calls.at(-1)?.[0];
      if (options?.getSocket === undefined) throw new Error('no socket hook');
      const callback = vi.fn();
      socketMock.connect.mockClear();
      options.getSocket({}, callback);
      expect(callback).toHaveBeenCalledWith(expect.any(Error), false);
      expect(socketMock.connect).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it('times out and closes a stalled transport', async () => {
    vi.useFakeTimers();
    try {
      const fake = transport();
      fake.sendMail.mockReturnValue(new Promise(() => undefined));
      const result = sendBriefEmail(smtp, brief(), {
        transport: fake,
        timeoutMs,
        network,
      });
      const assertion =
        expect(result).rejects.not.toBeInstanceOf(OutputRejectedError);
      await vi.advanceTimersByTimeAsync(timeoutMs);
      await assertion;
      expect(fake.close).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
