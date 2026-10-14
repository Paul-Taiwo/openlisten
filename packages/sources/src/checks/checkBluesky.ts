import { SOURCE_USER_AGENT, type Config } from '@openlisten/core';

import { BLUESKY_SESSION_PATH } from '../constants.ts';
import type { ConnectionCheck } from '../types.ts';

export async function checkBluesky(
  config: Config,
  fetcher: typeof fetch = fetch,
): Promise<ConnectionCheck> {
  if (
    config.BLUESKY_HANDLE === undefined ||
    config.BLUESKY_APP_PASSWORD === undefined
  )
    return 'missing';
  const response = await fetcher(
    new URL(BLUESKY_SESSION_PATH, config.BLUESKY_SERVICE_URL),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': SOURCE_USER_AGENT,
      },
      body: JSON.stringify({
        identifier: config.BLUESKY_HANDLE,
        password: config.BLUESKY_APP_PASSWORD,
      }),
      signal: AbortSignal.timeout(config.BLUESKY_REQUEST_TIMEOUT_MS),
      redirect: 'error',
    },
  ).catch(() => null);
  return response?.ok === true ? 'ok' : 'failed';
}
