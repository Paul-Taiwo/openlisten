import {
  MAX_TIMER_MS,
  SOURCE_USER_AGENT,
  type RawMention,
} from '@openlisten/core';
import { z } from 'zod';

import type { SourceAdapter } from './adapter.ts';
import { readFeedItems } from './feed.ts';
import { keywordMatcher } from './text.ts';

export const rssConfigSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
  timeoutMs: z.number().int().min(1).max(MAX_TIMER_MS),
});

export type RssConfig = z.infer<typeof rssConfigSchema>;

const cursorSchema = z.iso.datetime();

export function createRssAdapter(
  fetcher: (url: URL, init: RequestInit) => Promise<Response> = fetch,
  now: () => Date = () => new Date(),
): SourceAdapter<RssConfig> {
  return {
    type: 'rss',
    configSchema: rssConfigSchema,
    async fetchSince({ config, cursor, keywords }) {
      const since =
        cursor === null ? null : new Date(cursorSchema.parse(cursor));
      const response = await fetcher(new URL(config.url), {
        headers: { 'User-Agent': SOURCE_USER_AGENT },
        signal: AbortSignal.timeout(config.timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`Feed request failed: HTTP ${String(response.status)}`);
      }
      const matches = keywordMatcher(keywords);
      const fetchedAt = now();
      let newest = since;
      const mentions: RawMention[] = [];
      for (const item of readFeedItems(await response.text())) {
        if (item.date !== null && since !== null && item.date < since) {
          continue;
        }
        if (item.date !== null && (newest === null || item.date > newest)) {
          newest = item.date;
        }
        const text = [item.title, item.body].filter(Boolean).join('\n\n');
        if (item.link === null || !matches(text)) continue;
        mentions.push({
          sourceType: 'rss',
          externalId: item.link,
          url: item.link,
          author: item.author,
          text,
          createdAt: item.date ?? fetchedAt,
        });
      }
      return {
        mentions,
        nextCursor: newest === null ? cursor : newest.toISOString(),
        costUsd: 0,
      };
    },
  };
}
