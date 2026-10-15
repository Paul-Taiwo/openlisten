import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

import type { QueueName } from '../types.ts';

export function createQueues(connection: Redis): Record<QueueName, Queue> {
  return {
    'poll-source': new Queue('poll-source', { connection }),
    classify: new Queue('classify', { connection }),
    alerts: new Queue('alerts', { connection }),
    briefs: new Queue('briefs', { connection }),
    suggestions: new Queue('suggestions', { connection }),
  };
}
