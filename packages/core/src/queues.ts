import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export const QUEUE_NAMES = [
  'poll-source',
  'classify',
  'alerts',
  'briefs',
] as const;

export type QueueName = (typeof QUEUE_NAMES)[number];

export function createQueues(connection: Redis): Record<QueueName, Queue> {
  return {
    'poll-source': new Queue('poll-source', { connection }),
    classify: new Queue('classify', { connection }),
    alerts: new Queue('alerts', { connection }),
    briefs: new Queue('briefs', { connection }),
  };
}
