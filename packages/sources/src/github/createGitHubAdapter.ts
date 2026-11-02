import {
  GITHUB_MAX_SEARCH_RESULTS,
  SOURCE_USER_AGENT,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  type RawMention,
  WorkStoppedError,
  stoppableFetch,
} from '@openlisten/core';
import { setTimeout as sleep } from 'node:timers/promises';
import type { z } from 'zod';

import { GITHUB_API_VERSION, GITHUB_DISCUSSIONS_QUERY } from '../constants.ts';
import {
  githubConfigSchema,
  githubDiscussionsSchema,
  githubErrorsSchema,
  githubHeadersSchema,
  githubHttpErrorSchema,
  githubIssuesSchema,
  githubTimestampSchema,
} from '../schemas.ts';
import type { GitHubConfig, SourceAdapter } from '../types.ts';

export function createGitHubAdapter(
  fetcher: (url: URL, init: RequestInit) => Promise<Response>,
  now: () => Date,
  wait: (milliseconds: number) => Promise<void> = async (milliseconds) => {
    await sleep(milliseconds);
  },
): SourceAdapter<GitHubConfig> {
  return {
    type: 'github',
    configSchema: githubConfigSchema,
    async fetchSince({ config, cursor, keywords, signal }) {
      const send = stoppableFetch(fetcher, signal);
      const terms = [
        ...new Set(keywords.map((term) => term.trim()).filter(Boolean)),
      ];
      if (!config.token || terms.length === 0)
        return { mentions: [], nextCursor: cursor, costUsd: 0 };
      const until = Math.floor(now().getTime() / 1000);
      const since =
        cursor === null
          ? Math.max(0, until - config.initialLookbackHours * SECONDS_PER_HOUR)
          : Math.max(
              0,
              Math.floor(
                Date.parse(githubTimestampSchema.parse(cursor)) / 1000,
              ) -
                config.overlapMinutes * SECONDS_PER_MINUTE,
            );
      const mentions = new Map<string, RawMention>();
      let newest = cursor === null ? null : Date.parse(cursor);
      let blockedUntil = 0;

      async function request(url: URL, init: RequestInit): Promise<unknown> {
        let attempt = 0;
        let pendingMs = Math.max(0, blockedUntil - now().getTime());
        let resumeAt = 0;
        do {
          if (pendingMs > config.maxBackoffMs)
            throw new Error('GitHub rate limit requires a later poll');
          if (pendingMs > 0) await wait(pendingMs);
          blockedUntil = 0;
          const headers = new Headers(init.headers);
          headers.set('Authorization', `Bearer ${config.token ?? ''}`);
          headers.set('Accept', 'application/vnd.github+json');
          headers.set('User-Agent', SOURCE_USER_AGENT);
          headers.set('X-GitHub-Api-Version', GITHUB_API_VERSION);
          const response = await send(url, {
            ...init,
            headers,
            signal: AbortSignal.timeout(config.timeoutMs),
            redirect: 'error',
          });
          const rate = githubHeadersSchema(now().getTime()).parse({
            remaining: response.headers.get('x-ratelimit-remaining'),
            reset: response.headers.get('x-ratelimit-reset'),
            retryAfter: response.headers.get('retry-after'),
          });
          const body = await response.text();
          let data: unknown;
          try {
            data = JSON.parse(body);
          } catch {
            throw new Error(
              `GitHub returned a non-JSON response: HTTP ${String(response.status)}`,
            );
          }
          const graphErrors = githubErrorsSchema.safeParse(data);
          const httpError = githubHttpErrorSchema.safeParse(data);
          const rateLimited =
            response.status === 429 ||
            (response.status === 403 &&
              (rate.remaining === 0 ||
                rate.retryAfter !== null ||
                (httpError.success &&
                  /rate limit/i.test(httpError.data.message)))) ||
            (graphErrors.success &&
              graphErrors.data.errors.some(
                (error) => error.type === 'RATE_LIMITED',
              ));
          const resetMs =
            rate.remaining !== 0 || rate.reset === null
              ? 0
              : Math.max(0, rate.reset * 1000 - now().getTime());
          const retryMs = rate.retryAfter ?? 0;
          resumeAt =
            Math.max(resetMs, retryMs) || config.backoffMs * 2 ** attempt;
          if (rateLimited) {
            if (attempt >= config.retryAttempts)
              throw new Error('GitHub rate limit retry limit reached');
            attempt += 1;
            pendingMs = resumeAt;
          } else {
            if (!response.ok)
              throw new Error(
                `GitHub request failed: HTTP ${String(response.status)}`,
              );
            if (graphErrors.success)
              throw new Error('GitHub GraphQL request failed');
            if (rate.remaining === 0)
              blockedUntil =
                now().getTime() +
                (Math.max(resetMs, retryMs) || config.backoffMs);
            return data;
          }
        } while (attempt <= config.retryAttempts);
        throw new Error('GitHub rate limit retry limit reached');
      }

      function add(mention: RawMention, lower: number, upper: number) {
        const timestamp = mention.createdAt.getTime();
        if (timestamp < lower * 1000 || timestamp >= (upper + 1) * 1000)
          throw new Error(
            'GitHub response is outside the requested time window',
          );
        newest = Math.max(newest ?? timestamp, timestamp);
        mentions.set(mention.externalId, mention);
      }

      try {
        for (const keyword of terms) {
          const quoted = `"${keyword.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
          for (const kind of ['issues', 'discussions'] as const) {
            const windows = [{ lower: since, upper: until }];
            while (windows.length > 0) {
              const window = windows.pop();
              if (!window) break;
              const { lower, upper } = window;
              if (lower > upper) continue;
              const query = `${quoted} is:public in:title,body created:${new Date(lower * 1000).toISOString()}..${new Date(upper * 1000).toISOString()}${kind === 'issues' ? ' is:issue' : ' sort:created-desc'}`;
              let page = 1;
              let after: string | null = null;
              const seen = new Set<string>();
              let fetched = 0;
              let hasMore = true;
              while (hasMore) {
                if (kind === 'issues') {
                  const url = new URL('https://api.github.com/search/issues');
                  url.searchParams.set('q', query);
                  url.searchParams.set('sort', 'created');
                  url.searchParams.set('order', 'desc');
                  url.searchParams.set('per_page', String(config.pageSize));
                  url.searchParams.set('page', String(page));
                  const data = githubIssuesSchema.parse(await request(url, {}));
                  if (data.incomplete_results)
                    throw new Error(
                      'GitHub returned incomplete search results',
                    );
                  if (data.total_count > GITHUB_MAX_SEARCH_RESULTS) {
                    if (lower === upper)
                      throw new Error(
                        'GitHub search exceeds the per-second result limit',
                      );
                    const midpoint = Math.floor((lower + upper) / 2);
                    windows.push(
                      { lower, upper: midpoint },
                      { lower: midpoint + 1, upper },
                    );
                    break;
                  }
                  for (const issue of data.items) {
                    add(
                      {
                        sourceType: 'github',
                        externalId: `issue:${String(issue.id)}`,
                        url: issue.html_url,
                        author: issue.user?.login ?? null,
                        text: [issue.title.trim(), (issue.body ?? '').trim()]
                          .filter(Boolean)
                          .join('\n\n'),
                        createdAt: new Date(issue.created_at),
                      },
                      lower,
                      upper,
                    );
                  }
                  fetched += data.items.length;
                  hasMore = fetched < data.total_count;
                  if (hasMore && data.items.length === 0)
                    throw new Error(
                      'GitHub search ended before all results were returned',
                    );
                  page += 1;
                } else {
                  const data: z.infer<
                    typeof githubDiscussionsSchema
                  >['data']['search'] = githubDiscussionsSchema.parse(
                    await request(new URL('https://api.github.com/graphql'), {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        'User-Agent': SOURCE_USER_AGENT,
                      },
                      body: JSON.stringify({
                        query: GITHUB_DISCUSSIONS_QUERY,
                        variables: { query, first: config.pageSize, after },
                      }),
                    }),
                  ).data.search;
                  if (data.discussionCount > GITHUB_MAX_SEARCH_RESULTS) {
                    if (lower === upper)
                      throw new Error(
                        'GitHub search exceeds the per-second result limit',
                      );
                    const midpoint = Math.floor((lower + upper) / 2);
                    windows.push(
                      { lower, upper: midpoint },
                      { lower: midpoint + 1, upper },
                    );
                    break;
                  }
                  for (const discussion of data.nodes) {
                    if (discussion === null) continue;
                    add(
                      {
                        sourceType: 'github',
                        externalId: `discussion:${discussion.id}`,
                        url: discussion.url,
                        author: discussion.author?.login ?? null,
                        text: [
                          discussion.title.trim(),
                          discussion.bodyText.trim(),
                        ]
                          .filter(Boolean)
                          .join('\n\n'),
                        createdAt: new Date(discussion.createdAt),
                      },
                      lower,
                      upper,
                    );
                  }
                  fetched += data.nodes.length;
                  hasMore = data.pageInfo.hasNextPage;
                  if (
                    hasMore &&
                    (data.nodes.length === 0 ||
                      fetched >= GITHUB_MAX_SEARCH_RESULTS)
                  )
                    throw new Error(
                      'GitHub discussion search cannot make further progress',
                    );
                  if (!hasMore && fetched < data.discussionCount)
                    throw new Error(
                      'GitHub discussion search ended before all results were returned',
                    );
                  after = data.pageInfo.endCursor;
                  if (hasMore && (after === null || seen.has(after)))
                    throw new Error(
                      'GitHub returned a repeated or missing pagination cursor',
                    );
                  if (after !== null) seen.add(after);
                }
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
        nextCursor: newest === null ? cursor : new Date(newest).toISOString(),
        costUsd: 0,
      };
    },
  };
}
