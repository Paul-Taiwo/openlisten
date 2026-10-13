import {
  createDb,
  createQueues,
  createRedis,
  loadConfig,
  rebuildBudgetCounters,
  runMigrations,
} from '@openlisten/core';
import { Worker } from 'bullmq';
import { z } from 'zod';

import { dispatchClassify } from './dispatch.ts';
import { pollSource } from './poll.ts';
import { syncSchedules } from './schedule.ts';
import { createPollers } from './sources.ts';

const SYNC_SCHEDULER_ID = 'sync-schedules';
const MS_PER_SECOND = 1000;
const pollJobSchema = z.object({ sourceId: z.uuid() });

const config = loadConfig();
await runMigrations(config.DATABASE_URL);
console.log('Migrations applied');

const redis = createRedis(config.REDIS_URL);
const db = createDb(config.DATABASE_URL);
const rebuilt = await rebuildBudgetCounters(db, redis);
console.log(`Budget counters rebuilt: ${String(rebuilt)}`);

const queues = createQueues(redis);
await Promise.all(Object.values(queues).map((queue) => queue.waitUntilReady()));
console.log(
  `Queues connected: ${Object.values(queues)
    .map((queue) => queue.name)
    .join(', ')}`,
);

const pollQueue = queues['poll-source'];
const deps = {
  db,
  redis,
  classifyQueue: queues.classify,
  pollers: createPollers(config),
  config,
};
const pollWorker = new Worker(
  pollQueue.name,
  async (job) =>
    job.name === 'sync'
      ? Promise.all([
          syncSchedules(db, pollQueue, config),
          dispatchClassify(db, queues.classify, config),
        ])
      : pollSource(deps, pollJobSchema.parse(job.data).sourceId),
  { connection: redis, concurrency: config.WORKER_POLL_CONCURRENCY },
);
pollWorker.on('failed', (job, error) => {
  console.error(`Job ${job?.name ?? 'unknown'} failed: ${error.message}`);
});
pollWorker.on('error', (error) => {
  console.error(`Poll worker error: ${error.message}`);
});

const scheduled = await syncSchedules(db, pollQueue, config);
await pollQueue.upsertJobScheduler(
  SYNC_SCHEDULER_ID,
  { every: config.SCHEDULE_SYNC_SECONDS * MS_PER_SECOND },
  { name: 'sync' },
);
console.log(`Sources scheduled: ${String(scheduled)}`);

const shutdown = async () => {
  await pollWorker.close();
  await Promise.all(Object.values(queues).map((queue) => queue.close()));
  await redis.quit();
  await db.$client.end();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
