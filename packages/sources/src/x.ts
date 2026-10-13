import { createHash, randomUUID } from 'node:crypto';
import {
  BudgetExceededError,
  MAX_TIMER_MS,
  X_MIN_PAGE_SIZE,
  X_MAX_PAGE_SIZE,
  X_RECENT_SEARCH_MINUTES,
  MIN_POLL_INTERVAL_MINUTES,
  MAX_POLL_INTERVAL_MINUTES,
  type Config,
  type BudgetGuard,
  type RawMention,
} from '@openlisten/core';
import { z } from 'zod';

import type { FetchInput, SourceAdapter } from './adapter.ts';

const handleSchema = z.string().regex(/^[A-Za-z0-9_]{1,15}$/);
const languageSchema = z.string().regex(/^[a-z]{2,3}$/);
const idSchema = z.string().regex(/^\d{1,19}$/);
export const xConfigSchema = z.object({
  bearerToken: z.string().min(1),
  projectId: z.string().min(1),
  ownHandle: handleSchema.optional(),
  queryKey: z.string().min(1).optional(),
  initialLookbackHours: z.int().positive(),
  pricePerPostRead: z.number().nonnegative(),
  maxResults: z.int().min(X_MIN_PAGE_SIZE).max(X_MAX_PAGE_SIZE),
  timeoutMs: z.int().positive().max(MAX_TIMER_MS),
  pollIntervalMinutes: z
    .int()
    .min(MIN_POLL_INTERVAL_MINUTES)
    .max(MAX_POLL_INTERVAL_MINUTES),
  surgeMode: z.boolean().default(false),
  surgePollIntervalMinutes: z
    .int()
    .min(MIN_POLL_INTERVAL_MINUTES)
    .max(MAX_POLL_INTERVAL_MINUTES),
  languages: z.array(languageSchema),
  previewMaxResults: z.int().min(X_MIN_PAGE_SIZE).max(X_MAX_PAGE_SIZE),
  previewSampleMinutes: z.int().min(1).max(X_RECENT_SEARCH_MINUTES),
  previewCacheTtlSeconds: z.int().positive(),
});
export type XConfig = z.infer<typeof xConfigSchema>;
export interface XProjectConfig {
  projectId: string;
  ownHandle?: string;
  queryKey?: string;
  surgeMode?: boolean;
  pollIntervalMinutes?: number;
}
export function xConfigFromEnv(
  env: Config,
  project: XProjectConfig,
): XConfig | null {
  if (!env.X_BEARER_TOKEN) return null;
  return xConfigSchema.parse({
    ...project,
    bearerToken: env.X_BEARER_TOKEN,
    pricePerPostRead: env.X_PRICE_PER_POST_READ,
    initialLookbackHours: env.X_INITIAL_LOOKBACK_HOURS,
    maxResults: env.X_MAX_RESULTS,
    timeoutMs: env.X_REQUEST_TIMEOUT_MS,
    pollIntervalMinutes:
      project.pollIntervalMinutes ?? env.X_POLL_INTERVAL_MINUTES,
    surgePollIntervalMinutes: env.X_SURGE_POLL_INTERVAL_MINUTES,
    languages: env.X_QUERY_LANGUAGES,
    previewMaxResults: env.X_PREVIEW_MAX_RESULTS,
    previewSampleMinutes: env.X_PREVIEW_SAMPLE_MINUTES,
    previewCacheTtlSeconds: env.X_PREVIEW_CACHE_TTL_SECONDS,
  });
}
export interface XRegionPack {
  x_query?: { lang_filter: 'none' | string[] };
}
type XInput = FetchInput<XConfig, XRegionPack, BudgetGuard>;
const responseSchema = z.object({
  data: z
    .array(
      z.object({
        id: idSchema,
        text: z.string().min(1),
        author_id: idSchema,
        created_at: z.iso.datetime({ offset: true }),
      }),
    )
    .default([]),
  includes: z
    .object({
      users: z
        .array(
          z.object({
            id: idSchema,
            username: handleSchema,
          }),
        )
        .default([]),
    })
    .optional(),
  meta: z.object({
    newest_id: idSchema.optional(),
    next_token: z.string().min(1).optional(),
    result_count: z.int().nonnegative(),
  }),
  errors: z.array(z.unknown()).optional(),
});
export interface XPreviewCache {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    mode: 'EX',
    ttl: number,
    condition?: 'NX',
  ): Promise<unknown>;
  eval(
    script: string,
    count: number,
    key: string,
    owner: string,
  ): Promise<unknown>;
}
const previewSchema = z.object({
  sampledPosts: z.int().nonnegative(),
  sampleCostUsd: z.number().nonnegative(),
  estimatedMonthlyCostUsd: z.number().nonnegative(),
  lowerBound: z.boolean(),
});
export type XCostPreview = z.infer<typeof previewSchema>;
interface XOptions {
  fetch?: typeof globalThis.fetch;
  now?: () => Date;
  cache?: XPreviewCache;
}

function literal(value: string): string {
  const term = value.trim();
  if (!term || /["\\\r\n]/.test(term)) {
    throw new Error(
      'X keywords must be nonempty and cannot contain quotes, backslashes or newlines',
    );
  }
  if (term.startsWith('@')) return `@${handleSchema.parse(term.slice(1))}`;
  return `"${term}"`;
}

export function buildXQuery(input: XInput): string {
  const { config, keywords, negativeKeywords, packs } = input;
  if (!keywords.length) throw new Error('X search needs at least one keyword');
  const terms = [`(${keywords.map(literal).join(' OR ')})`, '-is:retweet'];
  if (config.ownHandle) terms.push(`-from:${config.ownHandle}`);
  terms.push(...negativeKeywords.map((term) => `-${literal(term)}`));
  const filters = packs.flatMap((pack) =>
    pack.x_query ? [pack.x_query.lang_filter] : [],
  );
  if (!filters.includes('none')) {
    const languages = [
      ...new Set([
        ...config.languages,
        ...filters.flatMap((filter) => (filter === 'none' ? [] : filter)),
      ]),
    ];
    if (languages.length)
      terms.push(
        `(${languages.map((lang) => `lang:${languageSchema.parse(lang)}`).join(' OR ')})`,
      );
  }
  return z
    .string()
    .max(512, 'X recent-search query exceeds the 512-character limit')
    .parse(terms.join(' '));
}

export function xPollIntervalMinutes(config: XConfig): number {
  return config.surgeMode
    ? config.surgePollIntervalMinutes
    : config.pollIntervalMinutes;
}

const gapSchema = z.object({
  sinceId: idSchema.nullable(),
  newestId: idSchema,
  untilId: idSchema,
  startTime: z.iso.datetime().nullable(),
});
class XRequestError extends Error {
  constructor(
    message: string,
    options?: ErrorOptions,
    readonly costUsd = 0,
  ) {
    super(message, options);
  }
}
function spendKey(input: XInput, query: string): string {
  return (
    input.config.queryKey ??
    `x:${createHash('sha256').update(query).digest('hex').slice(0, 24)}`
  );
}

export function createXAdapter(options: XOptions = {}): SourceAdapter<
  XConfig,
  XRegionPack,
  BudgetGuard
> & {
  preview(input: XInput): Promise<XCostPreview>;
} {
  const fetch = options.fetch ?? globalThis.fetch;
  const now = options.now ?? (() => new Date());
  const previews = new Map<string, Promise<XCostPreview>>();
  const request = async (
    input: XInput,
    params: URLSearchParams,
    maxResults: number,
  ) => {
    if (!input.budget) throw new Error('X requires a BudgetGuard');
    const queryKey = spendKey(input, params.get('query') ?? '');
    const worstCase = maxResults * input.config.pricePerPostRead;
    const reservation = await input.budget.reserve(worstCase);
    let response: Response;
    try {
      response = await fetch(
        `https://api.x.com/2/tweets/search/recent?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${input.config.bearerToken}` },
          signal: AbortSignal.timeout(input.config.timeoutMs),
        },
      );
    } catch (cause) {
      await reservation.settle(worstCase, queryKey);
      throw new XRequestError(
        'X request failed; worst-case spend recorded',
        { cause },
        worstCase,
      );
    }
    if (!response.ok) {
      try {
        const body = z
          .object({ data: z.array(z.unknown()).optional() })
          .parse(await response.json());
        if (body.data?.length) throw new Error('Posts in error response');
      } catch (cause) {
        await reservation.settle(worstCase, queryKey);
        throw new XRequestError(
          `Ambiguous X error (HTTP ${String(response.status)}); worst-case spend recorded`,
          { cause },
          worstCase,
        );
      }
      await reservation.release();
      throw new XRequestError(
        `X search failed (HTTP ${String(response.status)})`,
      );
    }
    let data: z.infer<typeof responseSchema>;
    try {
      data = responseSchema.parse(await response.json());
      if (
        data.data.length > maxResults ||
        data.meta.result_count !== data.data.length
      )
        throw new Error('Incomplete X response');
    } catch (cause) {
      await reservation.settle(worstCase, queryKey);
      throw new XRequestError(
        'Invalid X response; worst-case spend recorded',
        { cause },
        worstCase,
      );
    }
    const costUsd = data.data.length * input.config.pricePerPostRead;
    await reservation.settle(costUsd, queryKey);
    return { data, costUsd };
  };
  const parameters = (input: XInput, maxResults: number) =>
    new URLSearchParams({
      query: buildXQuery(input),
      max_results: String(maxResults),
      expansions: 'author_id',
      'tweet.fields': 'created_at,author_id',
      'user.fields': 'username',
      sort_order: 'recency',
    });
  return {
    type: 'x',
    configSchema: xConfigSchema,
    async fetchSince(input) {
      let gap: z.infer<typeof gapSchema> | null = input.cursor?.startsWith('{')
        ? gapSchema.parse(JSON.parse(input.cursor))
        : null;
      let newestId =
        gap?.newestId ??
        (input.cursor && !gap ? idSchema.parse(input.cursor) : null);
      let sinceId = gap?.sinceId ?? (gap ? null : newestId);
      let startTime =
        gap?.startTime ??
        (sinceId === null
          ? new Date(
              now().getTime() -
                Math.min(
                  input.config.initialLookbackHours * 60,
                  X_RECENT_SEARCH_MINUTES - 1,
                ) *
                  60000,
            ).toISOString()
          : null);
      let params = parameters(input, input.config.maxResults);
      const bounds = () => {
        if (sinceId) params.set('since_id', sinceId);
        else if (startTime) params.set('start_time', startTime);
        if (gap) params.set('until_id', gap.untilId);
      };
      bounds();
      let costUsd = 0;
      const mentions = new Map<string, RawMention>();
      const tokens = new Set<string>();
      let resuming = gap !== null;
      for (;;) {
        let page: Awaited<ReturnType<typeof request>>;
        try {
          page = await request(input, params, input.config.maxResults);
        } catch (cause) {
          if (
            (gap || mentions.size > 0) &&
            (cause instanceof BudgetExceededError ||
              cause instanceof XRequestError)
          ) {
            if (cause instanceof XRequestError) costUsd += cause.costUsd;
            return {
              mentions: [...mentions.values()],
              nextCursor: gap ? JSON.stringify(gap) : newestId,
              costUsd,
            };
          }
          throw cause;
        }
        costUsd += page.costUsd;
        const users = new Map(
          page.data.includes?.users.map((user) => [user.id, user.username]),
        );
        let oldestId: string | null = null;
        for (const post of page.data.data) {
          if (newestId === null || BigInt(post.id) > BigInt(newestId))
            newestId = post.id;
          if (oldestId === null || BigInt(post.id) < BigInt(oldestId))
            oldestId = post.id;
          mentions.set(post.id, {
            sourceType: 'x',
            externalId: post.id,
            url: `https://x.com/i/web/status/${post.id}`,
            author: users.get(post.author_id) ?? null,
            text: post.text,
            createdAt: new Date(post.created_at),
          });
        }
        const token = page.data.meta.next_token;
        if (token) {
          if (oldestId && newestId)
            gap = { sinceId, newestId, untilId: oldestId, startTime };
          if (tokens.has(token)) {
            if (!gap)
              throw new Error('X repeated pagination token without progress');
            return {
              mentions: [...mentions.values()],
              nextCursor: JSON.stringify(gap),
              costUsd,
            };
          }
          tokens.add(token);
          params.set('next_token', token);
          continue;
        }
        gap = null;
        if (!resuming) break;
        resuming = false;
        sinceId = newestId;
        startTime = null;
        params = parameters(input, input.config.maxResults);
        bounds();
        tokens.clear();
      }
      return {
        mentions: [...mentions.values()],
        nextCursor: newestId,
        costUsd,
      };
    },
    async preview(input) {
      if (!input.budget) throw new Error('X requires a BudgetGuard');
      if (!options.cache) throw new Error('X preview requires a Redis cache');
      const { cache } = options;
      const params = parameters(input, input.config.previewMaxResults);
      const key = `preview:${createHash('sha256')
        .update(JSON.stringify([input.config, params.get('query')]))
        .digest('hex')}`;
      const existing = previews.get(key);
      if (existing) return existing;
      const pending = (async () => {
        const cached = await cache.get(key);
        if (cached) return previewSchema.parse(JSON.parse(cached));
        const lockKey = `${key}:lock`;
        const owner = randomUUID();
        const acquired = await cache.set(
          lockKey,
          owner,
          'EX',
          Math.max(
            input.config.previewCacheTtlSeconds,
            Math.ceil(input.config.timeoutMs / 1000) + 1,
          ),
          'NX',
        );
        if (acquired !== 'OK')
          throw new Error(
            'X preview already running; retry after it completes',
          );
        try {
          const rechecked = await cache.get(key);
          if (rechecked) return previewSchema.parse(JSON.parse(rechecked));
          const date = now();
          const end = new Date(date.getTime() - 10000);
          const sampleMs = Math.min(
            input.config.previewSampleMinutes * 60000,
            X_RECENT_SEARCH_MINUTES * 60000 - 11000,
          );
          params.set(
            'start_time',
            new Date(end.getTime() - sampleMs).toISOString(),
          );
          params.set('end_time', end.toISOString());
          const page = await request(
            input,
            params,
            input.config.previewMaxResults,
          );
          const monthMinutes =
            (Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) -
              Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)) /
            60000;
          const result = {
            sampledPosts: page.data.data.length,
            sampleCostUsd: page.costUsd,
            estimatedMonthlyCostUsd:
              (page.costUsd * monthMinutes * 60000) / sampleMs,
            lowerBound: Boolean(page.data.meta.next_token),
          };
          await cache.set(
            key,
            JSON.stringify(result),
            'EX',
            input.config.previewCacheTtlSeconds,
          );
          return result;
        } finally {
          await cache.eval(
            "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0",
            1,
            lockKey,
            owner,
          );
        }
      })();
      previews.set(key, pending);
      try {
        return await pending;
      } finally {
        previews.delete(key);
      }
    },
  };
}
