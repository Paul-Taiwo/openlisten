import { createQueues, type Db, type Logger } from '@openlisten/core';
import {
  connectedLinearTransport,
  refreshLinearGrant,
  createManualLinearIssue,
  sendBrief,
  sendBriefEmail,
  sendDigest,
  sendSpikeAlert,
} from '@openlisten/outputs';
import type { Redis } from 'ioredis';

import { createProcessorDeps } from '../../src/runtime/createProcessorDeps.ts';
import type { ProcessorDeps, RuntimeRegistry } from '../../src/types.ts';

export function processorDeps(options: {
  db: Db;
  redis: Redis;
  registry: RuntimeRegistry;
  prefix: string;
  logger: Logger;
  now: () => Date;
}): ProcessorDeps {
  return createProcessorDeps({
    ...options,
    appUrl: 'https://openlisten.example.test',
    queues: createQueues(options.redis, options.prefix),
    outputs: {
      sendDigest,
      createLinearIssue: createManualLinearIssue,
      sendSpikeAlert,
      sendBrief,
      sendBriefEmail,
      connectedLinearTransport,
      refreshLinearGrant,
    },
    contended: new Set(),
  });
}
