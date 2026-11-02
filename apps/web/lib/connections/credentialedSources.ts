import 'server-only';

import type { Config } from '@openlisten/core';
import { redditConfigFromEnv } from '@openlisten/sources';

export function credentialedSources(
  config: Config,
): { type: string; config: Record<string, unknown> }[] {
  const reddit = redditConfigFromEnv(config);
  return [
    config.X_BEARER_TOKEN === undefined ? null : 'x',
    reddit.clientId === undefined ||
    reddit.clientSecret === undefined ||
    reddit.username === undefined ||
    reddit.password === undefined ||
    reddit.userAgent === undefined
      ? null
      : 'reddit',
    config.GITHUB_TOKEN === undefined ? null : 'github',
    config.BLUESKY_HANDLE === undefined ||
    config.BLUESKY_APP_PASSWORD === undefined
      ? null
      : 'bluesky',
  ]
    .filter((type) => type !== null)
    .map((type) => ({ type, config: {} }));
}
