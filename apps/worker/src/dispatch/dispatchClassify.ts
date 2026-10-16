import { schema, type Config, type Db } from '@openlisten/core';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';

import type { DispatchFamily } from '../types.ts';
import { dispatchBatches } from './dispatchBatches.ts';

const { mentions } = schema;

const classifyFamily: DispatchFamily = {
  name: 'classify',
  batchId: mentions.classifyBatchId,
  queuedAt: mentions.classifyQueuedAt,
  pending: sql`(${mentions.classifiedAt} is null and ${mentions.duplicateOf} is null)`,
  terminal: sql`(${mentions.classifiedAt} is not null or ${mentions.duplicateOf} is not null)`,
  batchSize: (config) => config.CLASSIFY_BATCH_SIZE,
  queueLimit: (config) => config.CLASSIFY_CONCURRENCY,
  assign: (batchId) => ({ classifyBatchId: batchId, classifyQueuedAt: null }),
  queued: (at) => ({ classifyQueuedAt: at }),
};

export function dispatchClassify(
  db: Db,
  queue: Queue,
  config: Config,
  now: () => Date,
  workspaces: string[],
): Promise<number> {
  return dispatchBatches(db, queue, config, now, classifyFamily, workspaces);
}
