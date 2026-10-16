import {
  createDb,
  createLogger,
  loadPacks,
  createQueues,
  createRedis,
  leftoverEnvKeys,
  RETIRED_ENV_NOTICE,
  retiredEnvKeys,
  loadBootstrapConfig,
  rebuildBudgetCounters,
  runMigrations,
  operatorConfig,
} from '@openlisten/core';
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
  ENV_KEYS_IGNORED,
  IMPORT_REQUIRED,
  MS_PER_MINUTE,
  MS_PER_SECOND,
  OPERATOR_SETTINGS_INVALID,
  SPIKE_CHECK_JOB,
  SPIKE_CHECK_SCHEDULER_ID,
  SUGGEST_DISPATCH_JOB,
  SYNC_SCHEDULER_ID,
} from './constants.ts';
import { scheduleBriefChecks } from './briefs/scheduleBriefChecks.ts';
import { discoverSuggestions } from './suggestions/discoverSuggestions.ts';
import { dispatchSuggestions } from './suggestions/dispatchSuggestions.ts';
import { scheduleSuggestionChecks } from './suggestions/scheduleSuggestionChecks.ts';
import { sendDailyBriefs } from './briefs/sendDailyBriefs.ts';
import { checkSpikes } from './spikes/checkSpikes.ts';
import { dispatchAlerts } from './dispatch/dispatchAlerts.ts';
import { dispatchClassify } from './dispatch/dispatchClassify.ts';
import { pollSource } from './polling/pollSource.ts';
import { releaseAlertsBatch } from './dispatch/releaseAlertsBatch.ts';
import { releaseClassifyBatch } from './dispatch/releaseClassifyBatch.ts';
import { createRuntimeRegistry } from './runtime/createRuntimeRegistry.ts';
import { settleAdmission } from './runtime/settleAdmission.ts';
import {
  mentionBatchJobSchema,
  pollJobSchema,
  suggestJobSchema,
} from './schemas.ts';
import { warnUnavailablePacks } from './packs/warnUnavailablePacks.ts';
import { syncSchedules } from './polling/syncSchedules.ts';

const bootstrap = (() => {
  try {
    return loadBootstrapConfig();
  } catch (error) {
    createLogger({ name: 'worker' }).fatal({ err: error }, String(error));
    process.exit(1);
  }
})();
const logger = createLogger({
  name: 'worker',
  level: bootstrap.LOG_LEVEL,
  format: bootstrap.LOG_FORMAT,
});
await runMigrations(bootstrap.DATABASE_URL);
logger.info('Migrations applied');

const now = () => new Date();
const redis = createRedis(bootstrap.REDIS_URL);
const db = createDb(bootstrap.DATABASE_URL);
const instance = await operatorConfig(db, process.env);
if (instance.status !== 'ok') {
  logger.fatal(
    instance.status === 'import-required'
      ? IMPORT_REQUIRED
      : OPERATOR_SETTINGS_INVALID,
  );
  process.exit(1);
}
const { config } = instance;
const ignored = leftoverEnvKeys(process.env);
if (ignored.length > 0) logger.warn({ keys: ignored }, ENV_KEYS_IGNORED);
const retired = retiredEnvKeys(process.env);
if (retired.length > 0) logger.warn({ keys: retired }, RETIRED_ENV_NOTICE);
const packs = await loadPacks(config.REGION_PACKS).catch((error: unknown) => {
  logger.fatal({ err: error }, String(error));
  process.exit(1);
});
logger.info({ packs: packs.map((pack) => pack.id) }, 'Region packs loaded');
const rebuilt = await rebuildBudgetCounters(db, redis, now());
logger.info({ rebuilt }, 'Budget counters rebuilt');

const queues = createQueues(redis, bootstrap.QUEUE_PREFIX);
const queueConnection = { connection: redis, prefix: bootstrap.QUEUE_PREFIX };
await Promise.all(Object.values(queues).map((queue) => queue.waitUntilReady()));
logger.info(
  `Queues connected: ${Object.values(queues)
    .map((queue) => queue.name)
    .join(', ')}`,
);

const pollQueue = queues['poll-source'];
const registry = createRuntimeRegistry({
  db,
  env: process.env,
  logger,
  now,
  encryptionKey: bootstrap.ENCRYPTION_KEY,
});
const pollLogger = logger.child({ module: 'poll' });
const classifyLogger = logger.child({ module: 'classify' });
const alertsLogger = logger.child({ module: 'alerts' });
const outputs = {
  sendDigest,
  createLinearIssue,
  sendSpikeAlert,
  sendBrief,
  sendBriefEmail,
};
const runtimeFor = (projectId: string) => registry.forProject(projectId);
const operatorState = { available: true };

async function syncTick() {
  const operator = await operatorConfig(db, process.env);
  if (operator.status !== 'ok') {
    if (operatorState.available)
      logger.error(
        operator.status === 'import-required'
          ? IMPORT_REQUIRED
          : OPERATOR_SETTINGS_INVALID,
      );
    operatorState.available = false;
    return { status: 'operator-unavailable' };
  }
  operatorState.available = true;
  const ready = await registry.ready();
  const workspaces = ready.map((runtime) => runtime.workspaceId);
  const classifying = ready
    .filter((runtime) => runtime.llm !== null || runtime.jev !== null)
    .map((runtime) => runtime.workspaceId);
  const [scheduled] = await Promise.all([
    syncSchedules(db, pollQueue, registry, now(), logger),
    dispatchClassify(db, queues.classify, operator.config, now, classifying),
    dispatchAlerts(db, queues.alerts, operator.config, now, workspaces),
    warnUnavailablePacks(db, packs, logger),
  ]);
  return { status: 'synced', scheduled, workspaces: workspaces.length };
}

const pollWorker = new Worker(
  pollQueue.name,
  async (job) => {
    if (job.name === 'sync') return syncTick();
    const { sourceId } = pollJobSchema.parse(job.data);
    const admission = await registry.forSource(sourceId);
    if (admission.kind !== 'run')
      return { status: admission.kind === 'skip' ? 'skipped' : 'paused' };
    const { runtime } = admission;
    return pollSource(
      {
        db,
        redis,
        classifyQueue: queues.classify,
        alertsQueue: queues.alerts,
        pollers: runtime.pollers,
        classifierReady: runtime.llm !== null || runtime.jev !== null,
        config: runtime.config,
        limits: runtime.limits,
        logger: pollLogger,
        now,
      },
      sourceId,
    );
  },
  { ...queueConnection, concurrency: config.WORKER_POLL_CONCURRENCY },
);
pollWorker.on('failed', (job, error) => {
  logger.error({ err: error, job: job?.name, jobId: job?.id }, 'Job failed');
});
pollWorker.on('error', (error) => {
  logger.error({ err: error }, 'Poll worker error');
});

const classifyWorker = new Worker(
  queues.classify.name,
  async (job, token) => {
    const batchId = z.string().min(1).parse(job.id);
    const batch = mentionBatchJobSchema.parse(job.data);
    const release = () => releaseClassifyBatch(db, batchId, batch.mentionIds);
    const admission = await registry.forProject(batch.projectId);
    if (admission.kind !== 'run')
      return settleAdmission(job, token, admission, release, now());
    const { runtime } = admission;
    if (runtime.llm === null && runtime.jev === null)
      return settleAdmission(
        job,
        token,
        {
          kind: 'defer',
          workspaceId: runtime.workspaceId,
          reason: 'no-classifier',
        },
        release,
        now(),
      );
    return classifyJob(
      {
        workspaceId: runtime.workspaceId,
        db,
        redis,
        alertsQueue: queues.alerts,
        llm: runtime.llm,
        jev: runtime.jev,
        packs: runtime.packs,
        config: runtime.config,
        limits: runtime.limits,
        logger: classifyLogger,
        now,
      },
      batchId,
      batch,
    );
  },
  { ...queueConnection, concurrency: config.CLASSIFY_CONCURRENCY },
);
classifyWorker.on('failed', (job, error) => {
  logger.error({ err: error, jobId: job?.id }, 'Classify job failed');
});
classifyWorker.on('error', (error) => {
  logger.error({ err: error }, 'Classify worker error');
});

const alertsWorker = new Worker(
  queues.alerts.name,
  async (job, token) => {
    if (job.name === SPIKE_CHECK_JOB)
      return checkSpikes({
        db,
        outputs,
        logger: alertsLogger.child({ check: 'spikes' }),
        now,
        runtimeFor,
      });
    const batchId = z.string().min(1).parse(job.id);
    const batch = mentionBatchJobSchema.parse(job.data);
    const admission = await registry.forProject(batch.projectId);
    if (admission.kind !== 'run')
      return settleAdmission(
        job,
        token,
        admission,
        () => releaseAlertsBatch(db, batchId, batch.mentionIds),
        now(),
      );
    return alertsJob(
      {
        db,
        outputs,
        config: admission.runtime.config,
        logger: alertsLogger,
        now,
      },
      batch,
    );
  },
  queueConnection,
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
  { encryption: bootstrap.ENCRYPTION_KEY === undefined ? 'off' : 'on' },
  bootstrap.ENCRYPTION_KEY === undefined
    ? 'Alerts on, but routes are skipped until ENCRYPTION_KEY is set'
    : 'Alerts on',
);

const briefsWorker = new Worker(
  queues.briefs.name,
  () =>
    sendDailyBriefs({
      db,
      redis,
      outputs,
      logger: logger.child({ module: 'briefs' }),
      now,
      runtimeFor,
    }),
  queueConnection,
);
await scheduleBriefChecks(queues.briefs, config);
briefsWorker.on('failed', (job, error) => {
  logger.error({ err: error, jobId: job?.id }, 'Brief job failed');
});
briefsWorker.on('error', (error) => {
  logger.error({ err: error }, 'Brief worker error');
});
logger.info(
  { everyMinutes: config.BRIEF_TICK_MINUTES },
  'Daily brief check scheduled',
);

const suggestionsWorker = new Worker(
  queues.suggestions.name,
  async (job, token) => {
    if (job.name === SUGGEST_DISPATCH_JOB) {
      const operator = await operatorConfig(db, process.env);
      if (operator.status !== 'ok') return 0;
      const ready = await registry.ready();
      return dispatchSuggestions(
        db,
        queues.suggestions,
        operator.config,
        now,
        ready.map((runtime) => runtime.workspaceId),
      );
    }
    const { projectId } = suggestJobSchema.parse(job.data);
    const admission = await registry.forProject(projectId);
    if (admission.kind !== 'run')
      return settleAdmission(
        job,
        token,
        admission,
        () => Promise.resolve(),
        now(),
      );
    const { runtime } = admission;
    return discoverSuggestions(
      {
        db,
        redis,
        llm: runtime.llm,
        config: runtime.config,
        limits: runtime.limits,
        logger: logger.child({ module: 'suggestions' }),
        now,
      },
      projectId,
    );
  },
  queueConnection,
);
await scheduleSuggestionChecks(queues.suggestions, config);
suggestionsWorker.on('failed', (job, error) => {
  logger.error({ err: error, jobId: job?.id }, 'Suggestion job failed');
});
suggestionsWorker.on('error', (error) => {
  logger.error({ err: error }, 'Suggestion worker error');
});

await warnUnavailablePacks(db, packs, logger);
const synced = await syncTick();
await pollQueue.upsertJobScheduler(
  SYNC_SCHEDULER_ID,
  { every: config.SCHEDULE_SYNC_SECONDS * MS_PER_SECOND },
  { name: 'sync' },
);
logger.info(synced, 'Sources scheduled');

const shutdown = async () => {
  logger.info('Shutting down');
  await pollWorker.close();
  await classifyWorker.close();
  await alertsWorker.close();
  await briefsWorker.close();
  await suggestionsWorker.close();
  await Promise.all(Object.values(queues).map((queue) => queue.close()));
  await redis.quit();
  await db.$client.end();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
logger.info('Worker ready');
