import { vi } from 'vitest';
import { z } from 'zod';

import type {
  AlertMention,
  Digest,
  SpikeAlert,
  SpikePost,
} from '../src/types.ts';

export interface RecordedCall {
  url: URL;
  init: RequestInit;
  body: Record<string, unknown>;
}

function formOrJson(body: string): Record<string, unknown> {
  try {
    return z.record(z.string(), z.unknown()).parse(JSON.parse(body));
  } catch {
    return Object.fromEntries(new URLSearchParams(body));
  }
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
      body: formOrJson(z.string().parse(init.body)),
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

export function spikePost(): SpikePost {
  return {
    url: 'https://example.com/posts/1',
    sourceType: 'x',
    author: 'Somebody',
    text: 'RAW POST TEXT',
    summary: null,
    label: 'complaint',
    relevance: 75,
    createdAt: new Date('2026-10-14T00:30:00Z'),
    foundersTagged: ['zurifounder'],
  };
}
export function spikeAlert(): SpikeAlert {
  return {
    project: { id: '11111111-1111-4111-8111-111111111111', name: 'Zuripay' },
    detectedAt: new Date('2026-10-14T01:00:00Z'),
    windowMinutes: 60,
    mentions: 137,
    authors: 43,
    weightedCount: 151,
    baselinePerWindow: 6,
    founderTags: 7,
    labelCounts: [
      { label: 'complaint', count: 91 },
      { label: 'bug', count: 44 },
      { label: 'unlabelled', count: 2 },
    ],
    topPosts: [spikePost()],
    surge: {
      requestedHours: 3,
      grantedHours: 2.5,
      until: new Date('2026-10-14T03:30:00Z'),
      projectedCostUsd: 1.2,
      remainingBudgetUsd: 3.4,
    },
  };
}

export const clock = () => new Date('2026-10-14T00:00:00Z');
