import {
  SOURCE_USER_AGENT,
  type RawMention,
  WorkStoppedError,
  stoppableFetch,
} from '@openlisten/core';

import { LOBSTERS_BASE_URL, LOBSTERS_COMMENT_AUTHOR } from '../constants.ts';
import { keywordMatcher } from '../text/keywordMatcher.ts';
import { mentionText } from '../text/mentionText.ts';
import { plainText } from '../text/plainText.ts';
import { readFeedItems } from '../text/readFeedItems.ts';
import {
  lobstersConfigSchema,
  lobstersCursorSchema,
  lobstersStoriesSchema,
} from '../schemas.ts';
import type { LobstersConfig, SourceAdapter } from '../types.ts';

function later(a: Date | null, b: Date): Date {
  return a === null || b > a ? b : a;
}

export function createLobstersAdapter(
  fetcher: (url: URL, init: RequestInit) => Promise<Response>,
): SourceAdapter<LobstersConfig> {
  return {
    type: 'lobsters',
    configSchema: lobstersConfigSchema,
    async fetchSince({ config, cursor, keywords, signal }) {
      const send = stoppableFetch(fetcher, signal);
      const get = async (path: string) => {
        const response = await send(new URL(path, LOBSTERS_BASE_URL), {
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
          : lobstersCursorSchema.parse(JSON.parse(cursor));
      const storiesSince =
        parsed.stories === null ? null : new Date(parsed.stories);
      const commentsSince =
        parsed.comments === null ? null : new Date(parsed.comments);
      const matches = keywordMatcher(keywords);
      const mentions = new Map<string, RawMention>();

      let newestStory = storiesSince;
      let newestComment = commentsSince;
      try {
        for (let page = 1; ; page += 1) {
          const path =
            page === 1 ? '/newest.json' : `/newest/page/${String(page)}.json`;
          const stories = lobstersStoriesSchema.parse(
            await (await get(path)).json(),
          );
          let reachedCursor = storiesSince === null || stories.length === 0;
          for (const story of stories) {
            const createdAt = new Date(story.created_at);
            if (storiesSince !== null && createdAt < storiesSince) {
              reachedCursor = true;
              continue;
            }
            newestStory = later(newestStory, createdAt);
            const text = mentionText([
              story.title,
              plainText(story.description),
              story.url,
            ]);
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

        const comments = readFeedItems(
          await (await get('/comments.rss')).text(),
        );
        for (const comment of comments) {
          if (comment.date === null || comment.link === null) continue;
          if (commentsSince !== null && comment.date < commentsSince) continue;
          newestComment = later(newestComment, comment.date);
          const text = mentionText([comment.body]);
          if (!matches(text)) continue;
          const externalId = new URL(comment.link).pathname.slice(1);
          mentions.set(externalId, {
            sourceType: 'lobsters',
            externalId,
            url: comment.link,
            author:
              LOBSTERS_COMMENT_AUTHOR.exec(comment.author ?? '')?.[1] ??
              comment.author,
            text,
            createdAt: comment.date,
          });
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
