import { schema } from '@openlisten/core';
import { sql } from 'drizzle-orm';

import type { DispatchFamily } from '../types.ts';

const { mentions } = schema;

export const classifyFamily: DispatchFamily = {
  name: 'classify',
  batchId: mentions.classifyBatchId,
  queuedAt: mentions.classifyQueuedAt,
  heldAt: mentions.classifyHeldAt,
  failures: mentions.classifyFailures,
  failedBatch: mentions.classifyFailedBatch,
  pending: sql`(${mentions.classifiedAt} is null and ${mentions.duplicateOf} is null)`,
  terminal: sql`(${mentions.classifiedAt} is not null or ${mentions.duplicateOf} is not null)`,
  batchSize: (config) => config.CLASSIFY_BATCH_SIZE,
  queueLimit: (config) => config.CLASSIFY_CONCURRENCY,
  assign: (batchId) => ({ classifyBatchId: batchId, classifyQueuedAt: null }),
  queued: (at) => ({ classifyQueuedAt: at }),
  release: () => ({ classifyBatchId: null, classifyQueuedAt: null }),
  hold: (reason, at) => ({ classifyHeldAt: at, classifyHeldReason: reason }),
  failed: (batchId) => ({
    classifyFailures: sql`${mentions.classifyFailures} + 1`,
    classifyFailedBatch: batchId,
  }),
};
