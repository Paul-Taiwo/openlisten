import { vi } from 'vitest';
import { z } from 'zod';

import type { AlertMention, Digest } from '../src/types.ts';

export interface RecordedCall {
  url: URL;
  init: RequestInit;
  body: Record<string, unknown>;
}

export function recordingFetch(
  respond: (call: RecordedCall, index: number) => Response | Promise<Response>,
) {
  const calls: RecordedCall[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init = {}) => {
    const call = {
      url: new URL(
        z
          .union([z.string(), z.instanceof(URL)])
          .parse(input)
          .toString(),
      ),
      init,
      body: z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(z.string().parse(init.body))),
    };
    calls.push(call);
    return respond(call, calls.length - 1);
  });
  return { fetch, calls };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function digest(count = 1): Digest {
  return {
    project: { id: 'project-1', name: 'Zuripay' },
    mentions: Array.from({ length: count }, (value, index) => ({
      id: `mention-${String(index)}`,
      url: `https://example.com/posts/${String(index)}`,
      sourceType: 'hn',
      author: 'Someone',
      text: 'Charged twice for my transfer',
      label: 'double_debit',
      parentLabel: 'complaint',
      sentiment: 'angry',
      relevance: 75,
      summary: null,
      createdAt: new Date('2026-10-14T00:00:00Z'),
    })),
  };
}

export function firstMention(input: Digest): AlertMention {
  const [mention] = input.mentions;
  if (mention === undefined) throw new Error('fixture missing');
  return mention;
}
