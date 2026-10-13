import {
  BLUESKY_MAX_PAGE_SIZE,
  MAX_TIMER_MS,
  httpsOriginSchema,
  SOURCE_USER_AGENT,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  type RawMention,
} from '@openlisten/core';
import { createHash } from 'node:crypto';
import { z } from 'zod';

import type { SourceAdapter } from './adapter.ts';

const SERVICE_PROXY = 'did:web:api.bsky.app#bsky_appview';

export const blueskyConfigSchema = z.object({
  handle: z.string().min(1).optional(),
  appPassword: z.string().min(1).optional(),
  serviceUrl: httpsOriginSchema,
  pageSize: z.number().int().min(1).max(BLUESKY_MAX_PAGE_SIZE),
  timeoutMs: z.number().int().min(1).max(MAX_TIMER_MS),
  initialLookbackHours: z.number().int().positive(),
  overlapMinutes: z.number().int().nonnegative(),
});

export type BlueskyConfig = z.infer<typeof blueskyConfigSchema>;

const timestampSchema = z.iso.datetime({ offset: true });
const didSchema = z.string().regex(/^did:[a-z0-9]+:[^/?#\s]+$/);
const sessionSchema = z.object({
  accessJwt: z.string().min(1),
  refreshJwt: z.string().min(1),
  did: didSchema,
  handle: z.string().min(1),
  active: z.boolean().optional(),
});
type Session = z.infer<typeof sessionSchema>;
const expiredSchema = z.object({ error: z.literal('ExpiredToken') });

const postSchema = z
  .object({
    uri: z
      .string()
      .regex(/^at:\/\/did:[^/]+\/app\.bsky\.feed\.post\/[a-zA-Z0-9._~:-]+$/),
    author: z.object({ did: didSchema, handle: z.string().min(1) }),
    record: z.object({
      $type: z.literal('app.bsky.feed.post'),
      text: z.string(),
      createdAt: timestampSchema,
    }),
    indexedAt: timestampSchema,
  })
  .refine(
    (post) =>
      post.uri.startsWith(`at://${post.author.did}/app.bsky.feed.post/`),
    { error: 'Bluesky post URI does not match its author' },
  );
const searchSchema = z.object({
  posts: z.array(postSchema),
  cursor: z.string().min(1).optional(),
});

export function createBlueskyAdapter(
  fetcher: (url: URL, init: RequestInit) => Promise<Response> = fetch,
  now: () => Date = () => new Date(),
): SourceAdapter<BlueskyConfig> {
  const sessions = new Map<string, Promise<Session>>();
  return {
    type: 'bluesky',
    configSchema: blueskyConfigSchema,
    async fetchSince({ config, cursor, keywords }) {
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
                Date.parse(timestampSchema.parse(cursor)) -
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
      async function login(): Promise<Session> {
        const response = await fetcher(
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
        const session = sessionSchema.parse(await response.json());
        if (session.active === false)
          throw new Error('Bluesky account is not active');
        return session;
      }
      async function refresh(session: Session): Promise<Session> {
        try {
          const response = await fetcher(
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
          const updated = sessionSchema.parse(await response.json());
          if (updated.active === false)
            throw new Error('Bluesky account is not active');
          return updated;
        } catch (refreshError) {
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
      function cache(operation: () => Promise<Session>): Promise<Session> {
        const pending: Promise<Session> = operation().catch(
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
        async function send(session: Session): Promise<Response> {
          return fetcher(url, {
            headers: {
              Authorization: `Bearer ${session.accessJwt}`,
              'atproto-proxy': SERVICE_PROXY,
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
          expired = expiredSchema.safeParse(await response.json()).success;
        if (!expired) return response;
        const current = sessions.get(identity);
        const updated =
          current === original || current === undefined
            ? cache(() => refresh(session))
            : current;
        return send(await updated);
      }
      const mentions = new Map<string, RawMention>();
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
            url.searchParams.set('since', new Date(window.lower).toISOString());
            url.searchParams.set('until', new Date(window.upper).toISOString());
            url.searchParams.set('limit', String(config.pageSize));
            if (after !== undefined) url.searchParams.set('cursor', after);
            const response = await search(url);
            if (!response.ok)
              throw new Error(
                `Bluesky search failed: HTTP ${String(response.status)}`,
              );
            const data = searchSchema.parse(await response.json());
            for (const post of data.posts) {
              if (post.record.text.trim() === '') continue;
              const rkey = post.uri.slice(post.uri.lastIndexOf('/') + 1);
              mentions.set(post.uri, {
                sourceType: 'bluesky',
                externalId: post.uri,
                url: `https://bsky.app/profile/${encodeURIComponent(post.author.did)}/post/${encodeURIComponent(rkey)}`,
                author: post.author.handle,
                text: post.record.text,
                createdAt: new Date(post.record.createdAt),
              });
            }
            after = data.cursor;
            more = after !== undefined;
            if (after !== undefined) {
              if (data.posts.length === 0 || seen.has(after))
                throw new Error('Bluesky returned a stalled pagination cursor');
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
