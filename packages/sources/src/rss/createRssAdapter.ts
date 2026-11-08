import { SOURCE_USER_AGENT, type RawMention } from '@openlisten/core';

import { keywordMatcher } from '../text/keywordMatcher.ts';
import { mentionText } from '../text/mentionText.ts';
import { readFeedItems } from '../text/readFeedItems.ts';
import { rssConfigSchema, rssCursorSchema } from '../schemas.ts';
import type { RssConfig, SourceAdapter } from '../types.ts';

export function createRssAdapter(
  fetcher: (url: URL, init: RequestInit) => Promise<Response>,
  now: () => Date,
): SourceAdapter<RssConfig> {
  return {
    type: 'rss',
    configSchema: rssConfigSchema,
    async fetchSince({ config, cursor, keywords, signal }) {
      if (signal.aborted)
        return { mentions: [], nextCursor: cursor, costUsd: 0 };
      const since =
        cursor === null ? null : new Date(rssCursorSchema.parse(cursor));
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
        const text = mentionText([item.title, item.body]);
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
