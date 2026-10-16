import type { Config, QueueName } from '@openlisten/core';

import { FIXED_QUEUE_CONCURRENCY } from '../constants.ts';

export function fleetLimits(config: Config): [QueueName, number][] {
  return [
    ['poll-source', config.WORKER_POLL_CONCURRENCY],
    ['classify', config.CLASSIFY_CONCURRENCY],
    ['alerts', FIXED_QUEUE_CONCURRENCY],
    ['spikes', FIXED_QUEUE_CONCURRENCY],
    ['briefs', FIXED_QUEUE_CONCURRENCY],
    ['suggestions', FIXED_QUEUE_CONCURRENCY],
  ];
}
