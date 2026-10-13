import type { Config } from '@openlisten/core';

import { xConfigSchema } from '../schemas.ts';
import type { XConfig, XProjectConfig } from '../types.ts';

export function xConfigFromEnv(
  env: Config,
  project: XProjectConfig,
): XConfig | null {
  if (!env.X_BEARER_TOKEN) return null;
  return xConfigSchema.parse({
    ...project,
    bearerToken: env.X_BEARER_TOKEN,
    pricePerPostRead: env.X_PRICE_PER_POST_READ,
    initialLookbackHours: env.X_INITIAL_LOOKBACK_HOURS,
    maxResults: env.X_MAX_RESULTS,
    timeoutMs: env.X_REQUEST_TIMEOUT_MS,
    pollIntervalMinutes:
      project.pollIntervalMinutes ?? env.X_POLL_INTERVAL_MINUTES,
    surgePollIntervalMinutes: env.X_SURGE_POLL_INTERVAL_MINUTES,
    languages: env.X_QUERY_LANGUAGES,
    previewMaxResults: env.X_PREVIEW_MAX_RESULTS,
    previewSampleMinutes: env.X_PREVIEW_SAMPLE_MINUTES,
    previewCacheTtlSeconds: env.X_PREVIEW_CACHE_TTL_SECONDS,
  });
}
