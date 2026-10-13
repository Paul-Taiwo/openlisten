import type {
  BudgetGuard,
  Config,
  Logger,
  Project,
  Source,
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
  type FetchResult,
} from '@openlisten/sources';

export interface PollContext {
  source: Source;
  project: Project;
  budget: BudgetGuard;
  surgeActive: boolean;
}

export type Poller = (context: PollContext) => Promise<FetchResult> | null;

function searchInput(context: PollContext) {
  return {
    cursor: context.source.cursor,
    keywords: context.project.keywords,
    negativeKeywords: context.project.negativeKeywords,
    packs: [],
  };
}

export function createPollers(
  config: Config,
  logger: Logger,
): Record<string, Poller> {
  const hn = createHackerNewsAdapter();
  const github = createGitHubAdapter();
  const bluesky = createBlueskyAdapter();
  const rss = createRssAdapter();
  const lobsters = createLobstersAdapter();
  const reddit = createRedditAdapter({
    logger: logger.child({ source: 'reddit' }),
  });
  const x = createXAdapter();

  return {
    hn: (context) =>
      hn.fetchSince({
        ...searchInput(context),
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
            ...searchInput(context),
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
            ...searchInput(context),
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
        ...searchInput(context),
        config: rssConfigSchema.parse({
          ...context.source.config,
          timeoutMs: config.RSS_REQUEST_TIMEOUT_MS,
        }),
      }),
    lobsters: (context) =>
      lobsters.fetchSince({
        ...searchInput(context),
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
        : reddit.fetchSince({ ...searchInput(context), config: redditConfig });
    },
    x: (context) => {
      const { project, source } = context;
      const xConfig = xConfigFromEnv(config, {
        projectId: project.id,
        surgeMode: context.surgeActive,
        pollIntervalMinutes: source.pollIntervalMinutes,
        ...(project.xHandle === null ? {} : { ownHandle: project.xHandle }),
      });
      return xConfig === null
        ? null
        : x.fetchSince({
            ...searchInput(context),
            config: xConfig,
            budget: context.budget,
          });
    },
  };
}
