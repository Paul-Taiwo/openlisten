import {
  SOURCE_USER_AGENT,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  type RawMention,
  WorkStoppedError,
  stoppableFetch,
} from '@openlisten/core';
import { createHash } from 'node:crypto';

import { BLUESKY_SERVICE_PROXY } from '../constants.ts';
import { mentionText } from '../text/mentionText.ts';
import {
  blueskyConfigSchema,
  blueskyExpiredSchema,
  blueskySearchSchema,
  blueskySessionSchema,
  blueskyTimestampSchema,
} from '../schemas.ts';
import type { BlueskyConfig, BlueskySession, SourceAdapter } from '../types.ts';

export function createBlueskyAdapter(
  fetcher: (url: URL, init: RequestInit) => Promise<Response>,
  now: () => Date,
): SourceAdapter<BlueskyConfig> {
  const sessions = new Map<string, Promise<BlueskySession>>();
  return {
    type: 'bluesky',
    configSchema: blueskyConfigSchema,
    async fetchSince({ config, cursor, keywords, signal }) {
      const gated = stoppableFetch(fetcher, signal);
      const terms = [
        ...new Set(keywords.map((term) => term.trim()).filter(Boolean)),
      ];
      if (!config.handle || !config.appPassword || terms.length === 0)
        return { mentions: [], nextCursor: cursor, costUsd: 0 };
      const until = now().toISOString();
      const since =
        cursor === null
          ? new Date(
              Math.max(
                0,
                Date.parse(until) -
                  config.initialLookbackHours * SECONDS_PER_HOUR * 1000,
              ),
            ).toISOString()
          : new Date(
              Math.max(
                0,
                Date.parse(blueskyTimestampSchema.parse(cursor)) -
                  config.overlapMinutes * SECONDS_PER_MINUTE * 1000,
              ),
            ).toISOString();
      if (Date.parse(since) >= Date.parse(until))
        return { mentions: [], nextCursor: cursor, costUsd: 0 };
      const service = new URL(config.serviceUrl);
      const identity = createHash('sha256')
        .update(
          JSON.stringify([service.origin, config.handle, config.appPassword]),
        )
        .digest('hex');
      async function login(): Promise<BlueskySession> {
        const response = await gated(
          new URL('/xrpc/com.atproto.server.createSession', service),
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': SOURCE_USER_AGENT,
            },
            body: JSON.stringify({
              identifier: config.handle,
              password: config.appPassword,
            }),
            signal: AbortSignal.timeout(config.timeoutMs),
            redirect: 'error',
          },
        );
        if (!response.ok)
          throw new Error(
            `Bluesky login failed: HTTP ${String(response.status)}`,
          );
        const session = blueskySessionSchema.parse(await response.json());
        if (session.active === false)
          throw new Error('Bluesky account is not active');
        return session;
      }
      async function refresh(session: BlueskySession): Promise<BlueskySession> {
        try {
          const response = await gated(
            new URL('/xrpc/com.atproto.server.refreshSession', service),
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${session.refreshJwt}`,
                'User-Agent': SOURCE_USER_AGENT,
              },
              signal: AbortSignal.timeout(config.timeoutMs),
              redirect: 'error',
            },
          );
          if (!response.ok)
            throw new Error(
              `Bluesky refresh failed: HTTP ${String(response.status)}`,
            );
          const updated = blueskySessionSchema.parse(await response.json());
          if (updated.active === false)
            throw new Error('Bluesky account is not active');
          return updated;
        } catch (refreshError) {
          if (refreshError instanceof WorkStoppedError) throw refreshError;
          try {
            return await login();
          } catch (loginError) {
            throw new AggregateError(
              [refreshError, loginError],
              'Bluesky session recovery failed',
            );
          }
        }
      }
      function cache(
        operation: () => Promise<BlueskySession>,
      ): Promise<BlueskySession> {
        const pending: Promise<BlueskySession> = operation().catch(
          (error: unknown) => {
            if (sessions.get(identity) === pending) sessions.delete(identity);
            throw error;
          },
        );
        sessions.set(identity, pending);
        return pending;
      }
      async function search(url: URL): Promise<Response> {
        const original = sessions.get(identity) ?? cache(login);
        async function send(session: BlueskySession): Promise<Response> {
          return gated(url, {
            headers: {
              Authorization: `Bearer ${session.accessJwt}`,
              'atproto-proxy': BLUESKY_SERVICE_PROXY,
              'User-Agent': SOURCE_USER_AGENT,
            },
            signal: AbortSignal.timeout(config.timeoutMs),
            redirect: 'error',
          });
        }
        const session = await original;
        const response = await send(session);
        let expired = response.status === 401;
        if (response.status === 400)
          expired = blueskyExpiredSchema.safeParse(
            await response.json(),
          ).success;
        if (!expired) return response;
        const current = sessions.get(identity);
        const updated =
          current === original || current === undefined
            ? cache(() => refresh(session))
            : current;
        return send(await updated);
      }
      const mentions = new Map<string, RawMention>();
      try {
        for (const term of terms) {
          const windows = [
            { lower: Date.parse(since), upper: Date.parse(until) },
          ];
          while (windows.length > 0) {
            const window = windows.pop();
            if (!window) break;
            let after: string | undefined;
            const seen = new Set<string>();
            let more = true;
            while (more) {
              const url = new URL('/xrpc/app.bsky.feed.searchPosts', service);
              url.searchParams.set(
                'q',
                /\s/.test(term)
                  ? `"${term.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
                  : term,
              );
              url.searchParams.set('sort', 'latest');
              url.searchParams.set(
                'since',
                new Date(window.lower).toISOString(),
              );
              url.searchParams.set(
                'until',
                new Date(window.upper).toISOString(),
              );
              url.searchParams.set('limit', String(config.pageSize));
              if (after !== undefined) url.searchParams.set('cursor', after);
              const response = await search(url);
              if (!response.ok)
                throw new Error(
                  `Bluesky search failed: HTTP ${String(response.status)}`,
                );
              const data = blueskySearchSchema.parse(await response.json());
              for (const post of data.posts) {
                if (post.record.text.trim() === '') continue;
                const rkey = post.uri.slice(post.uri.lastIndexOf('/') + 1);
                mentions.set(post.uri, {
                  sourceType: 'bluesky',
                  externalId: post.uri,
                  url: `https://bsky.app/profile/${encodeURIComponent(post.author.did)}/post/${encodeURIComponent(rkey)}`,
                  author: post.author.handle,
                  text: mentionText([post.record.text]),
                  createdAt: new Date(post.record.createdAt),
                });
              }
              after = data.cursor;
              more = after !== undefined;
              if (after !== undefined) {
                if (data.posts.length === 0 || seen.has(after))
                  throw new Error(
                    'Bluesky returned a stalled pagination cursor',
                  );
                seen.add(after);
              } else if (data.posts.length >= config.pageSize) {
                if (window.upper - window.lower <= 1)
                  throw new Error(
                    'Bluesky search exceeds the minimum time-window result limit',
                  );
                const midpoint = Math.floor((window.lower + window.upper) / 2);
                windows.push(
                  { lower: window.lower, upper: midpoint },
                  { lower: midpoint, upper: window.upper },
                );
              }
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
        nextCursor:
          mentions.size === 0
            ? cursor
            : new Date(
                Math.max(
                  cursor === null ? 0 : Date.parse(cursor),
                  Date.parse(until),
                ),
              ).toISOString(),
        costUsd: 0,
      };
    },
  };
}
