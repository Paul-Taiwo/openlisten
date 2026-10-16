import { schema, type Config, type Db } from '@openlisten/core';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';

import { FIXED_QUEUE_CONCURRENCY } from '../constants.ts';
import type { DispatchFamily } from '../types.ts';
import { dispatchBatches } from './dispatchBatches.ts';

const { mentions } = schema;

const alertsFamily: DispatchFamily = {
  name: 'alerts',
  batchId: mentions.alertsBatchId,
  queuedAt: mentions.alertsQueuedAt,
  pending: sql`(${mentions.label} is not null and ${mentions.alertsSettledAt} is null)`,
  terminal: sql`(${mentions.alertsSettledAt} is not null)`,
  batchSize: (config) => config.ALERTS_BATCH_SIZE,
  queueLimit: () => FIXED_QUEUE_CONCURRENCY,
  assign: (batchId) => ({ alertsBatchId: batchId, alertsQueuedAt: null }),
  queued: (at) => ({ alertsQueuedAt: at }),
};

export function dispatchAlerts(
  db: Db,
  queue: Queue,
  config: Config,
  now: () => Date,
  workspaces: string[],
): Promise<number> {
  return dispatchBatches(db, queue, config, now, alertsFamily, workspaces);
}
