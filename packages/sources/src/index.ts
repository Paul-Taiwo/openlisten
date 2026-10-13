export type { FetchInput, FetchResult, SourceAdapter } from './adapter.ts';
export { createHackerNewsAdapter, hnConfigSchema } from './hn.ts';
export type { HnConfig } from './hn.ts';
export { createLobstersAdapter, lobstersConfigSchema } from './lobsters.ts';
export type { LobstersConfig } from './lobsters.ts';
export { createRssAdapter, rssConfigSchema } from './rss.ts';
export type { RssConfig } from './rss.ts';

export { createGitHubAdapter, githubConfigSchema } from './github.ts';
export type { GitHubConfig } from './github.ts';
export { createBlueskyAdapter, blueskyConfigSchema } from './bluesky.ts';
export type { BlueskyConfig } from './bluesky.ts';
export {
  createXAdapter,
  xConfigSchema,
  buildXQuery,
  xPollIntervalMinutes,
  xConfigFromEnv,
} from './x.ts';
export type {
  XConfig,
  XRegionPack,
  XPreviewCache,
  XCostPreview,
  XProjectConfig,
} from './x.ts';
export {
  createRedditAdapter,
  redditConfigSchema,
  redditConfigFromEnv,
} from './reddit.ts';
export type { RedditConfig } from './reddit.ts';
export { keywordMatcher } from './text.ts';
