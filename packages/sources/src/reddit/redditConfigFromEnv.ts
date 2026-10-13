import type { Config } from '@openlisten/core';

import { redditConfigSchema } from '../schemas.ts';
import type { RedditConfig } from '../types.ts';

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
