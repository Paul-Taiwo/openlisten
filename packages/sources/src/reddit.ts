import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  REDDIT_MAX_PAGE_SIZE,
  type Config,
  createLogger,
  type Logger,
  MAX_DATE_SECONDS,
  MAX_TIMER_MS,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  type RawMention,
} from '@openlisten/core';
import { z } from 'zod';

import type { SourceAdapter } from './adapter.ts';
import { keywordMatcher } from './text.ts';

const REDDIT_MAX_LISTING_RESULTS = 1000;
const credentialSchema = z.string().min(1).optional();
export const redditConfigSchema = z.object({
  clientId: credentialSchema,
  clientSecret: credentialSchema,
  username: credentialSchema,
  password: credentialSchema,
  userAgent: z
    .string()
    .min(1)
    .regex(/^[^\r\n]+$/)
    .optional(),
  pageSize: z.int().min(1).max(REDDIT_MAX_PAGE_SIZE),
  timeoutMs: z.int().min(1).max(MAX_TIMER_MS),
  initialLookbackHours: z.int().positive(),
  overlapMinutes: z.int().nonnegative(),
  maxWaitMs: z.int().min(1).max(MAX_TIMER_MS),
  retryAttempts: z.int().nonnegative(),
});
export type RedditConfig = z.infer<typeof redditConfigSchema>;
export function redditConfigFromEnv(env: Config): RedditConfig {
  return redditConfigSchema.parse({
    clientId: env.REDDIT_CLIENT_ID,
    clientSecret: env.REDDIT_CLIENT_SECRET,
    username: env.REDDIT_USERNAME,
    password: env.REDDIT_PASSWORD,
    userAgent: env.REDDIT_USER_AGENT,
    pageSize: env.REDDIT_PAGE_SIZE,
    timeoutMs: env.REDDIT_REQUEST_TIMEOUT_MS,
    initialLookbackHours: env.REDDIT_INITIAL_LOOKBACK_HOURS,
    overlapMinutes: env.SEARCH_OVERLAP_MINUTES,
    maxWaitMs: env.REDDIT_MAX_WAIT_MS,
    retryAttempts: env.REDDIT_RETRY_ATTEMPTS,
  });
}
const timestampSchema = z.number().nonnegative().max(MAX_DATE_SECONDS);
const cursorSchema = z
  .string()
  .regex(/^\d+(?:\.\d+)?$/)
  .transform(Number)
  .pipe(timestampSchema);
const tokenSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.literal('bearer'),
  expires_in: z.int().positive(),
});
const postSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+$/),
    name: z.string().regex(/^t3_[a-z0-9]+$/),
    title: z.string(),
    selftext: z.string(),
    author: z.string().nullable(),
    created_utc: timestampSchema,
    permalink: z
      .string()
      .regex(/^\/r\/[A-Za-z0-9_]+\/comments\/[a-z0-9]+\/(?:[^\s?#\\]*)$/),
  })
  .refine(
    (post) =>
      post.name === `t3_${post.id}` &&
      new URL(post.permalink, 'https://www.reddit.com').pathname.split(
        '/',
      )[4] === post.id,
    'Reddit post identity does not match its permalink',
  );
const listingSchema = z.object({
  kind: z.literal('Listing'),
  data: z.object({
    after: z
      .string()
      .regex(/^t3_[a-z0-9]+$/)
      .nullable(),
    children: z.array(z.object({ kind: z.literal('t3'), data: postSchema })),
  }),
});
const rateNumber = z.coerce.number().nonnegative();
interface RedditOptions {
  fetch?: typeof globalThis.fetch;
  now?: () => Date;
  wait?: (milliseconds: number) => Promise<void>;
  logger?: Logger;
}
interface RedditCredentials {
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  userAgent: string;
}
interface Session {
  token: string;
  expiresAt: number;
}

function searchQuery(keywords: string[]): string {
  const terms = [
    ...new Set(keywords.map((keyword) => keyword.trim()).filter(Boolean)),
  ];
  if (terms.some((term) => /["\\\r\n]/.test(term)))
    throw new Error(
      'Reddit keywords cannot contain quotes, backslashes or newlines',
    );
  return z
    .string()
    .max(512, 'Reddit query exceeds the 512-character limit')
    .parse(`(${terms.map((term) => `"${term}"`).join(' OR ')})`);
}

export function createRedditAdapter(
  options: RedditOptions = {},
): SourceAdapter<RedditConfig> {
  const fetch = options.fetch ?? globalThis.fetch;
  const now = options.now ?? (() => new Date());
  const logger = options.logger ?? createLogger({ name: 'reddit' });
  const wait =
    options.wait ??
    (async (ms) => {
      await sleep(ms);
    });
  const sessions = new Map<string, Promise<Session>>();
  const cooldowns = new Map<string, number>();
  const lanes = new Map<string, Promise<void>>();

  const send = (
    key: string,
    config: RedditConfig,
    url: URL,
    init: RequestInit,
  ): Promise<Response> => {
    const previous = lanes.get(key) ?? Promise.resolve();
    const operation = async () => {
      for (let attempt = 0; ; attempt += 1) {
        const delay = Math.max(0, (cooldowns.get(key) ?? 0) - now().getTime());
        if (delay > config.maxWaitMs)
          throw new Error('Reddit rate-limit wait exceeds configured maximum');
        if (delay) await wait(delay);
        let response: Response;
        try {
          response = await fetch(url, {
            ...init,
            redirect: 'error',
            signal: AbortSignal.timeout(config.timeoutMs),
          });
        } catch (cause) {
          throw new Error('Reddit request failed', { cause });
        }
        const remaining = response.headers.get('x-ratelimit-remaining');
        const reset = response.headers.get('x-ratelimit-reset');
        if (
          remaining !== null &&
          rateNumber.parse(remaining) < 1 &&
          reset !== null
        ) {
          cooldowns.set(key, now().getTime() + rateNumber.parse(reset) * 1000);
        }
        if (response.status !== 429) return response;
        const retry = response.headers.get('retry-after');
        if (retry !== null) {
          const seconds = rateNumber.safeParse(retry);
          const retryMs = seconds.success
            ? seconds.data * 1000
            : Math.max(
                0,
                z.number().parse(Date.parse(retry)) - now().getTime(),
              );
          cooldowns.set(
            key,
            Math.max(cooldowns.get(key) ?? 0, now().getTime() + retryMs),
          );
        }
        if (attempt >= config.retryAttempts || !cooldowns.has(key))
          throw new Error('Reddit rate limit exceeded');
        await response.body?.cancel();
      }
    };
    const current = previous.then(operation, operation);
    lanes.set(
      key,
      current.then(
        () => undefined,
        () => undefined,
      ),
    );
    return current;
  };

  const sessionFor = async (
    key: string,
    config: RedditConfig,
    credentials: RedditCredentials,
  ): Promise<{ session: Promise<Session>; value: Session }> => {
    let session = sessions.get(key);
    if (!session) {
      session = (async () => {
        const response = await send(
          key,
          config,
          new URL('https://www.reddit.com/api/v1/access_token'),
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString('base64')}`,
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': credentials.userAgent,
            },
            body: new URLSearchParams({
              grant_type: 'password',
              username: credentials.username,
              password: credentials.password,
            }).toString(),
          },
        );
        if (!response.ok)
          throw new Error(
            `Reddit authentication failed (HTTP ${String(response.status)})`,
          );
        let token: z.infer<typeof tokenSchema>;
        try {
          token = tokenSchema.parse(await response.json());
        } catch (cause) {
          throw new Error('Invalid Reddit authentication response', { cause });
        }
        return {
          token: token.access_token,
          expiresAt: now().getTime() + token.expires_in * 1000,
        };
      })();
      sessions.set(key, session);
    }
    let value: Session;
    try {
      value = await session;
    } catch (cause) {
      if (sessions.get(key) === session) sessions.delete(key);
      throw cause;
    }
    if (value.expiresAt <= now().getTime()) {
      if (sessions.get(key) === session) sessions.delete(key);
      return sessionFor(key, config, credentials);
    }
    return { session, value };
  };

  return {
    type: 'reddit',
    configSchema: redditConfigSchema,
    async fetchSince({ config, cursor, keywords, negativeKeywords }) {
      if (
        !config.clientId ||
        !config.clientSecret ||
        !config.username ||
        !config.password ||
        !config.userAgent ||
        !keywords.some((term) => term.trim())
      )
        return { mentions: [], nextCursor: cursor, costUsd: 0 };
      const credentials: RedditCredentials = {
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        username: config.username,
        password: config.password,
        userAgent: config.userAgent,
      };
      const previous = cursor === null ? null : cursorSchema.parse(cursor);
      const until = Math.floor(now().getTime() / 1000);
      const since = Math.max(
        0,
        previous === null
          ? until - config.initialLookbackHours * SECONDS_PER_HOUR
          : previous - config.overlapMinutes * SECONDS_PER_MINUTE,
      );
      const key = createHash('sha256')
        .update(JSON.stringify(credentials))
        .digest('hex');
      const matches = keywordMatcher(keywords);
      const excludes = keywordMatcher(negativeKeywords);
      const params = new URLSearchParams({
        q: searchQuery(keywords),
        sort: 'new',
        t: 'all',
        type: 'link',
        limit: String(config.pageSize),
        raw_json: '1',
      });
      const mentions = new Map<string, RawMention>();
      const tokens = new Set<string>();
      let count = 0;
      let oldest: number | null = null;
      for (;;) {
        let auth = await sessionFor(key, config, credentials);
        const url = new URL(
          `https://oauth.reddit.com/search?${params.toString()}`,
        );
        const search = (token: string) =>
          send(key, config, url, {
            headers: {
              Authorization: `Bearer ${token}`,
              'User-Agent': credentials.userAgent,
            },
          });
        let response = await search(auth.value.token);
        if (response.status === 401) {
          await response.body?.cancel();
          if (sessions.get(key) === auth.session) sessions.delete(key);
          auth = await sessionFor(key, config, credentials);
          response = await search(auth.value.token);
        }
        if (!response.ok)
          throw new Error(
            `Reddit search failed (HTTP ${String(response.status)})`,
          );
        let page: z.infer<typeof listingSchema>;
        try {
          page = listingSchema.parse(await response.json());
        } catch (cause) {
          throw new Error('Invalid Reddit search response', { cause });
        }
        if (page.data.children.length > config.pageSize)
          throw new Error('Reddit search exceeded requested page size');
        count += page.data.children.length;
        let passedLowerBound = false;
        for (const { data: post } of page.data.children) {
          oldest = Math.min(oldest ?? post.created_utc, post.created_utc);
          if (post.created_utc < since) {
            passedLowerBound = true;
            continue;
          }
          if (post.created_utc > until) continue;
          const text = [post.title.trim(), post.selftext.trim()]
            .filter(Boolean)
            .join('\n\n');
          if (!matches(text) || excludes(text)) continue;
          mentions.set(post.id, {
            sourceType: 'reddit',
            externalId: post.id,
            url: `https://www.reddit.com${post.permalink}`,
            author: post.author === '[deleted]' ? null : post.author,
            text,
            createdAt: new Date(post.created_utc * 1000),
          });
        }
        if (passedLowerBound) break;
        if (count >= REDDIT_MAX_LISTING_RESULTS) {
          logger.warn(
            {
              keywords,
              limit: REDDIT_MAX_LISTING_RESULTS,
              oldestFetched: new Date((oldest ?? until) * 1000).toISOString(),
            },
            'Reddit search saturated; older posts in this window were not fetched',
          );
          break;
        }
        const token = page.data.after;
        if (!token) break;
        if (tokens.has(token) || page.data.children.length === 0)
          throw new Error('Reddit search pagination made no progress');
        tokens.add(token);
        params.set('after', token);
        params.set('count', String(count));
      }
      return {
        mentions: [...mentions.values()],
        nextCursor: String(Math.max(previous ?? 0, until)),
        costUsd: 0,
      };
    },
  };
}
