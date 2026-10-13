import {
  HN_MAX_HITS_PER_PAGE,
  MAX_DATE_SECONDS,
  MAX_TIMER_MS,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  type RawMention,
} from '@openlisten/core';
import { z } from 'zod';

import type { SourceAdapter } from './adapter.ts';
import { plainText } from './text.ts';

export const hnConfigSchema = z.object({
  hitsPerPage: z.number().int().min(1).max(HN_MAX_HITS_PER_PAGE),
  timeoutMs: z.number().int().min(1).max(MAX_TIMER_MS),
  initialLookbackHours: z.number().int().positive(),
  overlapMinutes: z.number().int().nonnegative(),
});

export type HnConfig = z.infer<typeof hnConfigSchema>;

const cursorSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().nonnegative().max(MAX_DATE_SECONDS));

const hitSchema = z.object({
  objectID: z.string().regex(/^\d+$/),
  author: z.string().nullable(),
  title: z.string().nullable().optional(),
  story_text: z.string().nullable().optional(),
  comment_text: z.string().nullable().optional(),
  created_at_i: z.number().int().nonnegative().max(MAX_DATE_SECONDS),
});

const responseSchema = z.object({ hits: z.array(hitSchema) });
export function createHackerNewsAdapter(
  fetcher: (url: URL, init: RequestInit) => Promise<Response> = fetch,
  now: () => Date = () => new Date(),
): SourceAdapter<HnConfig> {
  return {
    type: 'hn',
    configSchema: hnConfigSchema,
    async fetchSince({ config, cursor, keywords }) {
      const previous = cursor === null ? null : cursorSchema.parse(cursor);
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
          const response = await fetcher(url, {
            signal: AbortSignal.timeout(config.timeoutMs),
          });
          if (!response.ok) {
            throw new Error(
              `Hacker News search failed: HTTP ${String(response.status)}`,
            );
          }
          const { hits } = responseSchema.parse(await response.json());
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
            const text = [
              (hit.title ?? '').trim(),
              plainText(hit.story_text ?? ''),
              plainText(hit.comment_text ?? ''),
            ]
              .filter(Boolean)
              .join('\n\n');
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
      return {
        mentions: [...mentions.values()],
        nextCursor: newest === null ? cursor : String(newest),
        costUsd: 0,
      };
    },
  };
}
