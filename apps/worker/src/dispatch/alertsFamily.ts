import { schema } from '@openlisten/core';
import { sql } from 'drizzle-orm';

import { FIXED_QUEUE_CONCURRENCY } from '../constants.ts';
import type { DispatchFamily } from '../types.ts';

const { mentions } = schema;

export const alertsFamily: DispatchFamily = {
  name: 'alerts',
  batchId: mentions.alertsBatchId,
  queuedAt: mentions.alertsQueuedAt,
  heldAt: mentions.alertsHeldAt,
  failures: mentions.alertsFailures,
  failedBatch: mentions.alertsFailedBatch,
  pending: sql`(${mentions.label} is not null and ${mentions.classifiedAt} is not null and ${mentions.alertsSettledAt} is null)`,
  terminal: sql`(${mentions.alertsSettledAt} is not null)`,
  batchSize: (config) => config.ALERTS_BATCH_SIZE,
  queueLimit: () => FIXED_QUEUE_CONCURRENCY,
  assign: (batchId) => ({ alertsBatchId: batchId, alertsQueuedAt: null }),
  queued: (at) => ({ alertsQueuedAt: at }),
  release: () => ({ alertsBatchId: null, alertsQueuedAt: null }),
  hold: (reason, at) => ({ alertsHeldAt: at, alertsHeldReason: reason }),
  failed: (batchId) => ({
    alertsFailures: sql`${mentions.alertsFailures} + 1`,
    alertsFailedBatch: batchId,
  }),
};
