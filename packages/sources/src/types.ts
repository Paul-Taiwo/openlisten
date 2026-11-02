import type {
  RawMention,
  RegionPack,
  BudgetGuard,
  Logger,
  OutboundFetch,
  OutboundRefusalOutcome,
} from '@openlisten/core';
import type { DomUtils } from 'htmlparser2';
import type { z } from 'zod';

import type {
  blueskyConfigSchema,
  blueskySessionSchema,
  githubConfigSchema,
  hnConfigSchema,
  lobstersConfigSchema,
  redditConfigSchema,
  rssConfigSchema,
  xConfigSchema,
  xPreviewSchema,
} from './schemas.ts';

export interface FetchInput<Config, Pack, Budget> {
  config: Config;
  cursor: string | null;
  keywords: string[];
  negativeKeywords: string[];
  packs: Pack[];
  budget?: Budget;
}

export interface PollInput<Config, Pack, Budget> extends FetchInput<
  Config,
  Pack,
  Budget
> {
  signal: AbortSignal;
}

export interface FetchResult {
  mentions: RawMention[];
  nextCursor: string | null;
  costUsd: number;
}

export interface SourceAdapter<Config, Pack = unknown, Budget = unknown> {
  type: string;
  configSchema: z.ZodType<Config>;
  fetchSince(input: PollInput<Config, Pack, Budget>): Promise<FetchResult>;
}

export interface FeedItem {
  link: string | null;
  title: string;
  body: string;
  author: string | null;
  date: Date | null;
}

export type FeedElement = ReturnType<
  typeof DomUtils.getElementsByTagName
>[number];

export type HnConfig = z.infer<typeof hnConfigSchema>;
export type RssConfig = z.infer<typeof rssConfigSchema>;
export type LobstersConfig = z.infer<typeof lobstersConfigSchema>;
export type GitHubConfig = z.infer<typeof githubConfigSchema>;
export type BlueskyConfig = z.infer<typeof blueskyConfigSchema>;
export type BlueskySession = z.infer<typeof blueskySessionSchema>;
export type RedditConfig = z.infer<typeof redditConfigSchema>;
export interface RedditOptions {
  fetch: OutboundFetch;
  now: () => Date;
  wait?: (milliseconds: number) => Promise<void>;
  logger?: Logger;
}
export interface RedditCredentials {
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  userAgent: string;
}
export interface RedditSession {
  token: string;
  expiresAt: number;
}

export type XConfig = z.infer<typeof xConfigSchema>;
export interface XProjectConfig {
  projectId: string;
  ownHandle?: string;
  queryKey?: string;
  surgeMode?: boolean;
  pollIntervalMinutes?: number;
}
export type XRegionPack = RegionPack;
export type XInput = FetchInput<XConfig, XRegionPack, BudgetGuard>;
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
export type XCostPreview = z.infer<typeof xPreviewSchema>;
export interface XOptions {
  fetch: OutboundFetch;
  now: () => Date;
  cache?: XPreviewCache;
}
export type ConnectionCheck =
  'ok' | 'failed' | 'missing' | OutboundRefusalOutcome;
