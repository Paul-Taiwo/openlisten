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
import { resolveJev, resolveLlm } from '@openlisten/llm';
import {
  createLinearIssue,
  sendBrief,
  sendBriefEmail,
  sendDigest,
  sendSpikeAlert,
} from '@openlisten/outputs';
import { Worker } from 'bullmq';
import { z } from 'zod';

import { alertsJob } from './alerts/alertsJob.ts';
import { classifyJob } from './classify/classifyJob.ts';
import {
  BRIEFS_JOB,
  BRIEFS_SCHEDULER_ID,
  MS_PER_MINUTE,
  MS_PER_SECOND,
  SPIKE_CHECK_JOB,
  SPIKE_CHECK_SCHEDULER_ID,
  SYNC_SCHEDULER_ID,
} from './constants.ts';
import { briefCron } from './briefs/briefCron.ts';
import { sendDailyBriefs } from './briefs/sendDailyBriefs.ts';
import { checkSpikes } from './spikes/checkSpikes.ts';
import { createPollers } from './polling/createPollers.ts';
import { dispatchAlerts } from './dispatch/dispatchAlerts.ts';
import { dispatchClassify } from './dispatch/dispatchClassify.ts';
import { pollSource } from './polling/pollSource.ts';
import { mentionBatchJobSchema, pollJobSchema } from './schemas.ts';
import { warnUnavailablePacks } from './packs/warnUnavailablePacks.ts';
import { syncSchedules } from './polling/syncSchedules.ts';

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

const now = () => new Date();
const redis = createRedis(config.REDIS_URL);
const db = createDb(config.DATABASE_URL);
const rebuilt = await rebuildBudgetCounters(db, redis, now());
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
  pollers: createPollers(config, logger, packs, now),
  config,
  logger: logger.child({ module: 'poll' }),
  now,
};
const pollWorker = new Worker(
  pollQueue.name,
  async (job) =>
    job.name === 'sync'
      ? Promise.all([
          syncSchedules(db, pollQueue, config, now()),
          dispatchClassify(db, queues.classify, config, now),
          dispatchAlerts(db, queues.alerts, config, now),
          warnUnavailablePacks(db, packs, logger),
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
const jev = resolveJev(config);
const llmSetup = llm.status === 'ready' ? llm.setup : null;
const jevSetup = jev.status === 'ready' ? jev.setup : null;
const classifyWorker =
  llmSetup === null && jevSetup === null
    ? null
    : new Worker(
        queues.classify.name,
        async (job) =>
          classifyJob(
            {
              db,
              redis,
              alertsQueue: queues.alerts,
              llm: llmSetup,
              jev: jevSetup,
              packs,
              config,
              logger: logger.child({ module: 'classify' }),
              now,
            },
            z.string().min(1).parse(job.id),
            mentionBatchJobSchema.parse(job.data),
          ),
        { connection: redis, concurrency: config.CLASSIFY_CONCURRENCY },
      );
logger.info(
  {
    classifier: jevSetup?.classifier.model ?? llmSetup?.provider.model ?? null,
    summaries:
      jevSetup === null
        ? 'from classifier'
        : (llmSetup?.provider.model ?? 'off'),
    jev: jev.status === 'disabled' ? jev.reason : 'ready',
    llm: llm.status === 'disabled' ? llm.reason : 'ready',
  },
  classifyWorker === null
    ? 'Classification is off; mentions stay queued until Jev or an LLM is configured'
    : 'Classification on',
);
if (classifyWorker !== null) {
  classifyWorker.on('failed', (job, error) => {
    logger.error({ err: error, jobId: job?.id }, 'Classify job failed');
  });
  classifyWorker.on('error', (error) => {
    logger.error({ err: error }, 'Classify worker error');
  });
}

const outputs = {
  sendDigest,
  createLinearIssue,
  sendSpikeAlert,
  sendBrief,
  sendBriefEmail,
};
const alertsLogger = logger.child({ module: 'alerts' });
const alertsWorker = new Worker(
  queues.alerts.name,
  async (job) =>
    job.name === SPIKE_CHECK_JOB
      ? checkSpikes({
          db,
          outputs,
          packs,
          config,
          logger: alertsLogger.child({ check: 'spikes' }),
          now,
        })
      : alertsJob(
          { db, outputs, config, logger: alertsLogger, now },
          mentionBatchJobSchema.parse(job.data),
        ),
  { connection: redis },
);
await queues.alerts.upsertJobScheduler(
  SPIKE_CHECK_SCHEDULER_ID,
  { every: config.SPIKE_CHECK_MINUTES * MS_PER_MINUTE },
  {
    name: SPIKE_CHECK_JOB,
    opts: {
      attempts: config.POLL_JOB_ATTEMPTS,
      backoff: { type: 'exponential', delay: config.POLL_BACKOFF_MS },
    },
  },
);
alertsWorker.on('failed', (job, error) => {
  logger.error({ err: error, jobId: job?.id }, 'Alerts job failed');
});
alertsWorker.on('error', (error) => {
  logger.error({ err: error }, 'Alerts worker error');
});
logger.info(
  { encryption: config.ENCRYPTION_KEY === undefined ? 'off' : 'on' },
  config.ENCRYPTION_KEY === undefined
    ? 'Alerts on, but routes are skipped until ENCRYPTION_KEY is set'
    : 'Alerts on',
);

const briefsWorker = new Worker(
  queues.briefs.name,
  async () =>
    sendDailyBriefs({
      db,
      redis,
      outputs,
      llm: llmSetup,
      config,
      logger: logger.child({ module: 'briefs' }),
      now,
    }),
  { connection: redis },
);
await queues.briefs.upsertJobScheduler(
  BRIEFS_SCHEDULER_ID,
  { pattern: briefCron(config.BRIEF_TIME), tz: config.BRIEF_TIMEZONE },
  {
    name: BRIEFS_JOB,
    opts: {
      attempts: config.POLL_JOB_ATTEMPTS,
      backoff: { type: 'exponential', delay: config.POLL_BACKOFF_MS },
    },
  },
);
briefsWorker.on('failed', (job, error) => {
  logger.error({ err: error, jobId: job?.id }, 'Brief job failed');
});
briefsWorker.on('error', (error) => {
  logger.error({ err: error }, 'Brief worker error');
});
logger.info(
  {
    time: config.BRIEF_TIME,
    timeZone: config.BRIEF_TIMEZONE,
    writer: llmSetup === null ? 'code' : llmSetup.provider.model,
  },
  'Daily brief scheduled',
);

await warnUnavailablePacks(db, packs, logger);
const scheduled = await syncSchedules(db, pollQueue, config, now());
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
  await alertsWorker.close();
  await briefsWorker.close();
  await Promise.all(Object.values(queues).map((queue) => queue.close()));
  await redis.quit();
  await db.$client.end();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
logger.info('Worker ready');
