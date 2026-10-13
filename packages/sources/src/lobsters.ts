import {
  MAX_TIMER_MS,
  SOURCE_USER_AGENT,
  type RawMention,
} from '@openlisten/core';
import { z } from 'zod';

import type { SourceAdapter } from './adapter.ts';
import { readFeedItems } from './feed.ts';
import { keywordMatcher, plainText } from './text.ts';

export const lobstersConfigSchema = z.object({
  timeoutMs: z.number().int().min(1).max(MAX_TIMER_MS),
});

export type LobstersConfig = z.infer<typeof lobstersConfigSchema>;

const BASE_URL = 'https://lobste.rs';
const COMMENT_AUTHOR = /\(([^()]+)\)$/;

const cursorSchema = z.object({
  stories: z.iso.datetime().nullable(),
  comments: z.iso.datetime().nullable(),
});

const storySchema = z.object({
  short_id: z.string().min(1),
  short_id_url: z.url(),
  created_at: z.iso.datetime({ offset: true }),
  title: z.string(),
  url: z.string(),
  description: z.string(),
  submitter_user: z.string(),
});

const storiesSchema = z.array(storySchema);

function later(a: Date | null, b: Date): Date {
  return a === null || b > a ? b : a;
}

export function createLobstersAdapter(
  fetcher: (url: URL, init: RequestInit) => Promise<Response> = fetch,
): SourceAdapter<LobstersConfig> {
  return {
    type: 'lobsters',
    configSchema: lobstersConfigSchema,
    async fetchSince({ config, cursor, keywords }) {
      const get = async (path: string) => {
        const response = await fetcher(new URL(path, BASE_URL), {
          headers: { 'User-Agent': SOURCE_USER_AGENT },
          signal: AbortSignal.timeout(config.timeoutMs),
        });
        if (!response.ok) {
          throw new Error(
            `Lobsters request failed: HTTP ${String(response.status)}`,
          );
        }
        return response;
      };
      const parsed =
        cursor === null
          ? { stories: null, comments: null }
          : cursorSchema.parse(JSON.parse(cursor));
      const storiesSince =
        parsed.stories === null ? null : new Date(parsed.stories);
      const commentsSince =
        parsed.comments === null ? null : new Date(parsed.comments);
      const matches = keywordMatcher(keywords);
      const mentions = new Map<string, RawMention>();

      let newestStory = storiesSince;
      for (let page = 1; ; page += 1) {
        const path =
          page === 1 ? '/newest.json' : `/newest/page/${String(page)}.json`;
        const stories = storiesSchema.parse(await (await get(path)).json());
        let reachedCursor = storiesSince === null || stories.length === 0;
        for (const story of stories) {
          const createdAt = new Date(story.created_at);
          if (storiesSince !== null && createdAt < storiesSince) {
            reachedCursor = true;
            continue;
          }
          newestStory = later(newestStory, createdAt);
          const text = [story.title, plainText(story.description), story.url]
            .filter(Boolean)
            .join('\n\n');
          if (!matches(text)) continue;
          mentions.set(`s/${story.short_id}`, {
            sourceType: 'lobsters',
            externalId: `s/${story.short_id}`,
            url: story.short_id_url,
            author: story.submitter_user,
            text,
            createdAt,
          });
        }
        if (reachedCursor) break;
      }

      let newestComment = commentsSince;
      const comments = readFeedItems(await (await get('/comments.rss')).text());
      for (const comment of comments) {
        if (comment.date === null || comment.link === null) continue;
        if (commentsSince !== null && comment.date < commentsSince) continue;
        newestComment = later(newestComment, comment.date);
        if (!matches(comment.body)) continue;
        const externalId = new URL(comment.link).pathname.slice(1);
        mentions.set(externalId, {
          sourceType: 'lobsters',
          externalId,
          url: comment.link,
          author:
            COMMENT_AUTHOR.exec(comment.author ?? '')?.[1] ?? comment.author,
          text: comment.body,
          createdAt: comment.date,
        });
      }

      const next = {
        stories: newestStory?.toISOString() ?? null,
        comments: newestComment?.toISOString() ?? null,
      };
      return {
        mentions: [...mentions.values()],
        nextCursor:
          next.stories === null && next.comments === null
            ? cursor
            : JSON.stringify(next),
        costUsd: 0,
      };
    },
  };
}
