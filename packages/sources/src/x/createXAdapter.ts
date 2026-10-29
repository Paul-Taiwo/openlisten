import { randomUUID } from 'node:crypto';
import {
  BudgetExceededError,
  refusedBeforeDispatch,
  X_RECENT_SEARCH_MINUTES,
  stoppableFetch,
  stoppedWork,
  type BudgetGuard,
  type RawMention,
} from '@openlisten/core';
import { z } from 'zod';

import { buildXQuery } from './buildXQuery.ts';
import { cachedPreview } from './cachedPreview.ts';
import { xPreviewKey } from './xPreviewKey.ts';
import {
  xConfigSchema,
  xGapSchema,
  xIdSchema,
  xResponseSchema,
} from '../schemas.ts';
import type {
  SourceAdapter,
  XConfig,
  XCostPreview,
  XInput,
  XOptions,
  XRegionPack,
} from '../types.ts';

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
  return input.config.queryKey ?? query;
}

export function createXAdapter(options: XOptions): SourceAdapter<
  XConfig,
  XRegionPack,
  BudgetGuard
> & {
  preview(input: XInput): Promise<XCostPreview>;
} {
  const { fetch } = options;
  const { now } = options;
  const previews = new Map<string, Promise<XCostPreview>>();
  const request = async (
    input: XInput,
    params: URLSearchParams,
    maxResults: number,
    send: typeof fetch,
  ) => {
    if (!input.budget) throw new Error('X requires a BudgetGuard');
    const queryKey = spendKey(input, params.get('query') ?? '');
    const worstCase = maxResults * input.config.pricePerPostRead;
    const reservation = await input.budget.reserve(worstCase);
    let response: Response;
    try {
      response = await send(
        `https://api.x.com/2/tweets/search/recent?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${input.config.bearerToken}` },
          signal: AbortSignal.timeout(input.config.timeoutMs),
        },
      );
    } catch (cause) {
      if (refusedBeforeDispatch(cause)) {
        await reservation.closeAfterFailure(
          cause,
          0,
          queryKey,
          'x-recent-search',
        );
        throw new XRequestError('X request was refused before sending', {
          cause,
        });
      }
      await reservation.closeAfterFailure(
        cause,
        worstCase,
        queryKey,
        'x-recent-search',
      );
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
        await reservation.closeAfterFailure(
          cause,
          worstCase,
          queryKey,
          'x-recent-search',
        );
        throw new XRequestError(
          `Ambiguous X error (HTTP ${String(response.status)}); worst-case spend recorded`,
          { cause },
          worstCase,
        );
      }
      const failure = new XRequestError(
        `X search failed (HTTP ${String(response.status)})`,
      );
      await reservation.closeAfterFailure(
        failure,
        0,
        queryKey,
        'x-recent-search',
      );
      throw failure;
    }
    let data: z.infer<typeof xResponseSchema>;
    try {
      data = xResponseSchema.parse(await response.json());
      if (
        data.data.length > maxResults ||
        data.meta.result_count !== data.data.length
      )
        throw new Error('Incomplete X response');
    } catch (cause) {
      await reservation.closeAfterFailure(
        cause,
        worstCase,
        queryKey,
        'x-recent-search',
      );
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
      let gap: z.infer<typeof xGapSchema> | null = input.cursor?.startsWith('{')
        ? xGapSchema.parse(JSON.parse(input.cursor))
        : null;
      let newestId =
        gap?.newestId ??
        (input.cursor && !gap ? xIdSchema.parse(input.cursor) : null);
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
        if (input.signal.aborted)
          return {
            mentions: [...mentions.values()],
            nextCursor: gap ? JSON.stringify(gap) : newestId,
            costUsd,
          };
        let page: Awaited<ReturnType<typeof request>>;
        try {
          page = await request(
            input,
            params,
            input.config.maxResults,
            stoppableFetch(fetch, input.signal),
          );
        } catch (cause) {
          if (
            stoppedWork(cause) ||
            ((gap || mentions.size > 0) &&
              (cause instanceof BudgetExceededError ||
                cause instanceof XRequestError))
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
      const key = xPreviewKey(input);
      const existing = previews.get(key);
      if (existing) return existing;
      const pending = (async () => {
        const cached = cachedPreview(await cache.get(key));
        if (cached) return cached;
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
          const rechecked = cachedPreview(await cache.get(key));
          if (rechecked) return rechecked;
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
            fetch,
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
            sampledAt: date.toISOString(),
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
