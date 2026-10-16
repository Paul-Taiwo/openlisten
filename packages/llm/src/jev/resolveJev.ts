import type { OutboundFetch } from '@openlisten/core';

import type { JevConfig, ResolvedJev } from '../types.ts';
import { createJevClassifier } from './createJevClassifier.ts';

export function resolveJev(
  config: JevConfig,
  fetch: OutboundFetch,
): ResolvedJev {
  if (config.TYPESAFE_API_KEY === undefined) {
    return { status: 'disabled', reason: 'TYPESAFE_API_KEY is not set' };
  }
  return {
    status: 'ready',
    setup: {
      pricePerMtok: config.JEV_PRICE_PER_MTOK,
      concurrency: config.JEV_CONCURRENCY,
      classifier: createJevClassifier({
        apiKey: config.TYPESAFE_API_KEY,
        model: config.JEV_MODEL,
        timeoutMs: config.JEV_REQUEST_TIMEOUT_MS,
        minLabelConfidence: config.JEV_MIN_LABEL_CONFIDENCE,
        fetch,
      }),
    },
  };
}
