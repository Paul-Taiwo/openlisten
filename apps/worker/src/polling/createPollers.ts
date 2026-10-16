import {
  type Config,
  type Db,
  type Logger,
  type RegionPack,
  sourceInterval,
  type OperatorLimits,
  workspaceFetch,
} from '@openlisten/core';
import {
  blueskyConfigSchema,
  createBlueskyAdapter,
  createGitHubAdapter,
  createHackerNewsAdapter,
  createLobstersAdapter,
  createRedditAdapter,
  createRssAdapter,
  createXAdapter,
  githubConfigSchema,
  hnConfigSchema,
  lobstersConfigSchema,
  redditConfigFromEnv,
  rssConfigSchema,
  xConfigFromEnv,
} from '@openlisten/sources';

import type { Poller } from '../types.ts';
import { searchInput } from './searchInput.ts';

export function createPollers(
  db: Db,
  config: Config,
  limits: OperatorLimits,
  logger: Logger,
  packs: RegionPack[],
  now: () => Date,
  workspaceId: string,
): Record<string, Poller> {
  const publicRead = workspaceFetch(db, workspaceId, 'public-read');
  const credentialed = workspaceFetch(db, workspaceId, 'credentialed');
  const hn = createHackerNewsAdapter(publicRead, now);
  const github = createGitHubAdapter(credentialed, now);
  const bluesky = createBlueskyAdapter(credentialed, now);
  const rss = createRssAdapter(publicRead, now);
  const lobsters = createLobstersAdapter(publicRead);
  const reddit = createRedditAdapter({
    logger: logger.child({ source: 'reddit' }),
    now,
    fetch: credentialed,
  });
  const x = createXAdapter({ now, fetch: credentialed });

  return {
    hn: (context) =>
      hn.fetchSince({
        ...searchInput(context, packs),
        config: hnConfigSchema.parse({
          hitsPerPage: config.HN_HITS_PER_PAGE,
          timeoutMs: config.HN_REQUEST_TIMEOUT_MS,
          initialLookbackHours: config.HN_INITIAL_LOOKBACK_HOURS,
          overlapMinutes: config.SEARCH_OVERLAP_MINUTES,
        }),
      }),
    github: (context) =>
      config.GITHUB_TOKEN === undefined
        ? null
        : github.fetchSince({
            ...searchInput(context, packs),
            config: githubConfigSchema.parse({
              token: config.GITHUB_TOKEN,
              pageSize: config.GITHUB_PAGE_SIZE,
              timeoutMs: config.GITHUB_REQUEST_TIMEOUT_MS,
              initialLookbackHours: config.GITHUB_INITIAL_LOOKBACK_HOURS,
              overlapMinutes: config.SEARCH_OVERLAP_MINUTES,
              retryAttempts: config.GITHUB_RETRY_ATTEMPTS,
              backoffMs: config.GITHUB_BACKOFF_MS,
              maxBackoffMs: config.GITHUB_MAX_BACKOFF_MS,
            }),
          }),
    bluesky: (context) =>
      config.BLUESKY_HANDLE === undefined ||
      config.BLUESKY_APP_PASSWORD === undefined
        ? null
        : bluesky.fetchSince({
            ...searchInput(context, packs),
            config: blueskyConfigSchema.parse({
              handle: config.BLUESKY_HANDLE,
              appPassword: config.BLUESKY_APP_PASSWORD,
              serviceUrl: config.BLUESKY_SERVICE_URL,
              pageSize: config.BLUESKY_PAGE_SIZE,
              timeoutMs: config.BLUESKY_REQUEST_TIMEOUT_MS,
              initialLookbackHours: config.BLUESKY_INITIAL_LOOKBACK_HOURS,
              overlapMinutes: config.SEARCH_OVERLAP_MINUTES,
            }),
          }),
    rss: (context) =>
      rss.fetchSince({
        ...searchInput(context, packs),
        config: rssConfigSchema.parse({
          ...context.source.config,
          timeoutMs: config.RSS_REQUEST_TIMEOUT_MS,
        }),
      }),
    lobsters: (context) =>
      lobsters.fetchSince({
        ...searchInput(context, packs),
        config: lobstersConfigSchema.parse({
          timeoutMs: config.LOBSTERS_REQUEST_TIMEOUT_MS,
        }),
      }),
    reddit: (context) => {
      const redditConfig = redditConfigFromEnv(config);
      return redditConfig.clientId === undefined ||
        redditConfig.clientSecret === undefined ||
        redditConfig.username === undefined ||
        redditConfig.password === undefined ||
        redditConfig.userAgent === undefined
        ? null
        : reddit.fetchSince({
            ...searchInput(context, packs),
            config: redditConfig,
          });
    },
    x: (context) => {
      const { project, source } = context;
      const xConfig = xConfigFromEnv(config, {
        projectId: project.id,
        surgeMode: context.surgeActive,
        pollIntervalMinutes: sourceInterval(
          source.type,
          source.pollIntervalMinutes,
          config,
          limits,
        ),
        ownHandle: project.xHandle ?? undefined,
      });
      return xConfig === null
        ? null
        : x.fetchSince({
            ...searchInput(context, packs),
            config: xConfig,
            budget: context.budget,
          });
    },
  };
}
