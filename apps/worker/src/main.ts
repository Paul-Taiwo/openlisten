import {
  createDb,
  createLogger,
  loadPacks,
  createQueues,
  createRedis,
  loadConfig,
  rebuildBudgetCounters,
  runMigrations,
} from '@openlisten/core';
import { resolveLlm } from '@openlisten/llm';
import { Worker } from 'bullmq';
import { z } from 'zod';

import { classifyJob } from './classify.ts';
import { dispatchAlerts, dispatchClassify } from './dispatch.ts';
import { pollSource } from './poll.ts';
import { syncSchedules } from './schedule.ts';
import { createPollers } from './sources.ts';

const SYNC_SCHEDULER_ID = 'sync-schedules';
const MS_PER_SECOND = 1000;
const pollJobSchema = z.object({ sourceId: z.uuid() });
const classifyJobSchema = z.object({
  projectId: z.uuid(),
  mentionIds: z.array(z.uuid()).min(1),
});

const config = (() => {
  try {
    return loadConfig();
  } catch (error) {
    createLogger({ name: 'worker' }).fatal({ err: error }, String(error));
    process.exit(1);
  }
})();
const logger = createLogger({
  name: 'worker',
  level: config.LOG_LEVEL,
  format: config.LOG_FORMAT,
});
const packs = await loadPacks(config.REGION_PACKS).catch((error: unknown) => {
  logger.fatal({ err: error }, String(error));
  process.exit(1);
});
logger.info({ packs: packs.map((pack) => pack.id) }, 'Region packs loaded');
await runMigrations(config.DATABASE_URL);
logger.info('Migrations applied');

const redis = createRedis(config.REDIS_URL);
const db = createDb(config.DATABASE_URL);
const rebuilt = await rebuildBudgetCounters(db, redis);
logger.info({ rebuilt }, 'Budget counters rebuilt');

const queues = createQueues(redis);
await Promise.all(Object.values(queues).map((queue) => queue.waitUntilReady()));
logger.info(
  `Queues connected: ${Object.values(queues)
    .map((queue) => queue.name)
    .join(', ')}`,
);

const pollQueue = queues['poll-source'];
const deps = {
  db,
  redis,
  classifyQueue: queues.classify,
  alertsQueue: queues.alerts,
  pollers: createPollers(config, logger, packs),
  config,
  logger: logger.child({ module: 'poll' }),
};
const pollWorker = new Worker(
  pollQueue.name,
  async (job) =>
    job.name === 'sync'
      ? Promise.all([
          syncSchedules(db, pollQueue, config),
          dispatchClassify(db, queues.classify, config),
          dispatchAlerts(db, queues.alerts, config),
        ])
      : pollSource(deps, pollJobSchema.parse(job.data).sourceId),
  { connection: redis, concurrency: config.WORKER_POLL_CONCURRENCY },
);
pollWorker.on('failed', (job, error) => {
  logger.error({ err: error, job: job?.name, jobId: job?.id }, 'Job failed');
});
pollWorker.on('error', (error) => {
  logger.error({ err: error }, 'Poll worker error');
});

const llm = resolveLlm(config);
const classifyWorker =
  llm.status === 'disabled'
    ? null
    : new Worker(
        queues.classify.name,
        async (job) =>
          classifyJob(
            {
              db,
              redis,
              alertsQueue: queues.alerts,
              llm: llm.setup,
              packs,
              config,
              logger: logger.child({ module: 'classify' }),
            },
            z.string().min(1).parse(job.id),
            classifyJobSchema.parse(job.data),
          ),
        { connection: redis, concurrency: config.CLASSIFY_CONCURRENCY },
      );
if (classifyWorker === null) {
  logger.warn(
    { reason: llm.status === 'disabled' ? llm.reason : null },
    'Classification is off; mentions stay queued until the LLM is configured',
  );
} else {
  classifyWorker.on('failed', (job, error) => {
    logger.error({ err: error, jobId: job?.id }, 'Classify job failed');
  });
  classifyWorker.on('error', (error) => {
    logger.error({ err: error }, 'Classify worker error');
  });
  logger.info(
    { model: llm.status === 'ready' ? llm.setup.provider.model : null },
    'Classification on',
  );
}

const scheduled = await syncSchedules(db, pollQueue, config);
await pollQueue.upsertJobScheduler(
  SYNC_SCHEDULER_ID,
  { every: config.SCHEDULE_SYNC_SECONDS * MS_PER_SECOND },
  { name: 'sync' },
);
logger.info({ scheduled }, 'Sources scheduled');

const shutdown = async () => {
  logger.info('Shutting down');
  await pollWorker.close();
  await classifyWorker?.close();
  await Promise.all(Object.values(queues).map((queue) => queue.close()));
  await redis.quit();
  await db.$client.end();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
