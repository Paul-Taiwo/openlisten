import type { Config, OutboundFetch } from '@openlisten/core';

import { REDDIT_TOKEN_URL } from '../constants.ts';
import { redditConfigFromEnv } from '../reddit/redditConfigFromEnv.ts';
import type { ConnectionCheck } from '../types.ts';
import { connectionOutcome } from './connectionOutcome.ts';

export async function checkReddit(
  config: Config,
  fetcher: OutboundFetch,
): Promise<ConnectionCheck> {
  const reddit = redditConfigFromEnv(config);
  if (
    reddit.clientId === undefined ||
    reddit.clientSecret === undefined ||
    reddit.username === undefined ||
    reddit.password === undefined ||
    reddit.userAgent === undefined
  )
    return 'missing';
  return connectionOutcome(
    fetcher(REDDIT_TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${reddit.clientId}:${reddit.clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': reddit.userAgent,
      },
      body: new URLSearchParams({
        grant_type: 'password',
        username: reddit.username,
        password: reddit.password,
      }).toString(),
      signal: AbortSignal.timeout(reddit.timeoutMs),
      redirect: 'error',
    }),
  );
}
