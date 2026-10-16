import {
  SOURCE_USER_AGENT,
  type Config,
  type OutboundFetch,
} from '@openlisten/core';

import { GITHUB_API_VERSION, GITHUB_RATE_LIMIT_URL } from '../constants.ts';
import type { ConnectionCheck } from '../types.ts';
import { connectionOutcome } from './connectionOutcome.ts';

export async function checkGitHub(
  config: Config,
  fetcher: OutboundFetch,
): Promise<ConnectionCheck> {
  if (config.GITHUB_TOKEN === undefined) return 'missing';
  return connectionOutcome(
    fetcher(GITHUB_RATE_LIMIT_URL, {
      headers: {
        Authorization: `Bearer ${config.GITHUB_TOKEN}`,
        'User-Agent': SOURCE_USER_AGENT,
        'X-GitHub-Api-Version': GITHUB_API_VERSION,
      },
      signal: AbortSignal.timeout(config.GITHUB_REQUEST_TIMEOUT_MS),
      redirect: 'error',
    }),
  );
}
