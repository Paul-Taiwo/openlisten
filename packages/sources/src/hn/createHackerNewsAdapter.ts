import {
  HN_MAX_HITS_PER_PAGE,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  type RawMention,
  WorkStoppedError,
  stoppableFetch,
} from '@openlisten/core';

import { mentionText } from '../text/mentionText.ts';
import { plainText } from '../text/plainText.ts';
import {
  hnConfigSchema,
  hnCursorSchema,
  hnResponseSchema,
} from '../schemas.ts';
import type { HnConfig, SourceAdapter } from '../types.ts';

export function createHackerNewsAdapter(
  fetcher: (url: URL, init: RequestInit) => Promise<Response>,
  now: () => Date,
): SourceAdapter<HnConfig> {
  return {
    type: 'hn',
    configSchema: hnConfigSchema,
    async fetchSince({ config, cursor, keywords, signal }) {
      const send = stoppableFetch(fetcher, signal);
      const previous = cursor === null ? null : hnCursorSchema.parse(cursor);
      const since = Math.max(
        0,
        previous === null
          ? Math.floor(now().getTime() / 1000) -
              config.initialLookbackHours * SECONDS_PER_HOUR
          : previous - config.overlapMinutes * SECONDS_PER_MINUTE,
      );
      let newest = previous;
      const mentions = new Map<string, RawMention>();
      const terms = [
        ...new Set(keywords.map((term) => term.trim()).filter(Boolean)),
      ];

      try {
        for (const keyword of terms) {
          let upper: number | null = null;
          let pageSize = config.hitsPerPage;
          let hasMore = true;
          while (hasMore) {
            const url = new URL('https://hn.algolia.com/api/v1/search_by_date');
            url.searchParams.set('query', keyword);
            url.searchParams.set('tags', '(story,comment)');
            url.searchParams.set('hitsPerPage', String(pageSize));
            const filters = [`created_at_i>=${String(since)}`];
            if (upper !== null) filters.push(`created_at_i<=${String(upper)}`);
            url.searchParams.set('numericFilters', filters.join(','));
            const response = await send(url, {
              signal: AbortSignal.timeout(config.timeoutMs),
            });
            if (!response.ok) {
              throw new Error(
                `Hacker News search failed: HTTP ${String(response.status)}`,
              );
            }
            const { hits } = hnResponseSchema.parse(await response.json());
            let oldest: number | null = upper;
            for (const hit of hits) {
              if (
                hit.created_at_i < since ||
                (upper !== null && hit.created_at_i > upper)
              ) {
                throw new Error(
                  'Hacker News response is outside the requested time window',
                );
              }
              oldest = Math.min(oldest ?? hit.created_at_i, hit.created_at_i);
              newest = Math.max(newest ?? 0, hit.created_at_i);
              const text = mentionText([
                (hit.title ?? '').trim(),
                plainText(hit.story_text ?? ''),
                plainText(hit.comment_text ?? ''),
              ]);
              if (text === '') continue;
              mentions.set(hit.objectID, {
                sourceType: 'hn',
                externalId: hit.objectID,
                url: `https://news.ycombinator.com/item?id=${hit.objectID}`,
                author: hit.author,
                text,
                createdAt: new Date(hit.created_at_i * 1000),
              });
            }
            hasMore = hits.length >= pageSize;
            if (!hasMore) continue;
            if (oldest === upper) {
              if (pageSize === HN_MAX_HITS_PER_PAGE) {
                throw new Error(
                  'Hacker News timestamp exceeds the API page limit; cursor was not advanced',
                );
              }
              pageSize = Math.min(HN_MAX_HITS_PER_PAGE, pageSize * 2);
            } else {
              upper = oldest;
              pageSize = config.hitsPerPage;
            }
          }
        }
      } catch (error) {
        if (error instanceof WorkStoppedError)
          return {
            mentions: [...mentions.values()],
            nextCursor: cursor,
            costUsd: 0,
          };
        throw error;
      }
      return {
        mentions: [...mentions.values()],
        nextCursor: newest === null ? cursor : String(newest),
        costUsd: 0,
      };
    },
  };
}
