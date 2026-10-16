import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

import type { QueueName } from '../types.ts';

export function createQueues(
  connection: Redis,
  prefix: string,
): Record<QueueName, Queue> {
  return {
    'poll-source': new Queue('poll-source', { connection, prefix }),
    classify: new Queue('classify', { connection, prefix }),
    alerts: new Queue('alerts', { connection, prefix }),
    spikes: new Queue('spikes', { connection, prefix }),
    briefs: new Queue('briefs', { connection, prefix }),
    suggestions: new Queue('suggestions', { connection, prefix }),
  };
}
