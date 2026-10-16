import {
  createDb,
  createLogger,
  loadPacks,
  createQueues,
  createRedis,
  effectiveConfig,
  leftoverEnvKeys,
  RETIRED_ENV_NOTICE,
  retiredEnvKeys,
  loadBootstrapConfig,
  networkPolicyRevision,
  rebuildBudgetCounters,
  runMigrations,
  settingsRevision,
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
import { loadSettings } from './settings/loadSettings.ts';
import { buildRuntime } from './runtime/buildRuntime.ts';
import { refreshNetworkRuntime } from './runtime/refreshNetworkRuntime.ts';
import type { Runtime } from './types.ts';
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

const queues = createQueues(redis);
await Promise.all(Object.values(queues).map((queue) => queue.waitUntilReady()));
logger.info(
  `Queues connected: ${Object.values(queues)
    .map((queue) => queue.name)
    .join(', ')}`,
);

const pollQueue = queues['poll-source'];
const { workspaceId, locked, loaded } = await loadSettings(
  db,
  process.env,
  logger,
).catch((error: unknown) => {
  logger.fatal({ err: error }, String(error));
  process.exit(1);
});
let { revision } = loaded;
const initialNetworkRevision = await networkPolicyRevision(db, workspaceId);
let paused = true;
let runtime =
  loaded.status === 'ok'
    ? buildRuntime(
        db,
        loaded.config,
        loaded.limits,
        logger,
        packs,
        now,
        workspaceId,
        initialNetworkRevision,
      )
    : buildRuntime(
        db,
        config,
        instance.limits,
        logger,
        packs,
        now,
        workspaceId,
        initialNetworkRevision,
      );
let refreshing: Promise<void> | null = null;
let networkRefreshing: Promise<void> | null = null;
const started = new Set<Worker>();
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

const pollWorker = new Worker(
  pollQueue.name,
  async (job) => {
    if (job.name === 'sync') {
      await refreshRuntime();
      const { config: current, limits } = runtime;
      return Promise.all([
        syncSchedules(db, pollQueue, current, limits, now()),
        dispatchClassify(db, queues.classify, current, now),
        dispatchAlerts(db, queues.alerts, current, now),
        warnUnavailablePacks(db, packs, logger),
      ]);
    }
    if (paused) return { status: 'skipped' };
    const current = await currentRuntime();
    return pollSource(
      {
        db,
        redis,
        classifyQueue: queues.classify,
        alertsQueue: queues.alerts,
        pollers: current.pollers,
        config: current.config,
        limits: current.limits,
        logger: pollLogger,
        now,
      },
      pollJobSchema.parse(job.data).sourceId,
    );
  },
  { connection: redis, concurrency: config.WORKER_POLL_CONCURRENCY },
);
pollWorker.on('failed', (job, error) => {
  logger.error({ err: error, job: job?.name, jobId: job?.id }, 'Job failed');
});
pollWorker.on('error', (error) => {
  logger.error({ err: error }, 'Poll worker error');
});

const classifyWorker = new Worker(
  queues.classify.name,
  async (job) => {
    const { config: current, limits, llm, jev } = await currentRuntime();
    return classifyJob(
      {
        db,
        redis,
        alertsQueue: queues.alerts,
        llm,
        jev,
        packs,
        config: current,
        limits,
        logger: classifyLogger,
        now,
      },
      z.string().min(1).parse(job.id),
      mentionBatchJobSchema.parse(job.data),
    );
  },
  {
    connection: redis,
    concurrency: config.CLASSIFY_CONCURRENCY,
    autorun: false,
  },
);
classifyWorker.on('failed', (job, error) => {
  logger.error({ err: error, jobId: job?.id }, 'Classify job failed');
});
classifyWorker.on('error', (error) => {
  logger.error({ err: error }, 'Classify worker error');
});

const alertsWorker = new Worker(
  queues.alerts.name,
  async (job) => {
    const { config: current, limits } = runtime;
    return job.name === SPIKE_CHECK_JOB
      ? checkSpikes({
          db,
          outputs,
          packs,
          config: current,
          limits,
          logger: alertsLogger.child({ check: 'spikes' }),
          now,
        })
      : alertsJob(
          { db, outputs, config: current, logger: alertsLogger, now },
          mentionBatchJobSchema.parse(job.data),
        );
  },
  { connection: redis, autorun: false },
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
  async () => {
    const { config: current, limits, llm } = await currentRuntime();
    return sendDailyBriefs({
      db,
      redis,
      outputs,
      llm,
      config: current,
      limits,
      logger: logger.child({ module: 'briefs' }),
      now,
    });
  },
  { connection: redis, autorun: false },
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
  async (job) => {
    if (job.name === SUGGEST_DISPATCH_JOB)
      return dispatchSuggestions(db, queues.suggestions, runtime.config, now);
    const { config: current, limits, llm } = await currentRuntime();
    return discoverSuggestions(
      {
        db,
        redis,
        llm,
        config: current,
        limits,
        logger: logger.child({ module: 'suggestions' }),
        now,
      },
      suggestJobSchema.parse(job.data).projectId,
    );
  },
  { connection: redis, autorun: false },
);
await scheduleSuggestionChecks(queues.suggestions, config);
suggestionsWorker.on('failed', (job, error) => {
  logger.error({ err: error, jobId: job?.id }, 'Suggestion job failed');
});
suggestionsWorker.on('error', (error) => {
  logger.error({ err: error }, 'Suggestion worker error');
});

async function setRunning(worker: Worker, running: boolean): Promise<void> {
  if (!running) {
    if (started.has(worker)) await worker.pause(true);
    return;
  }
  if (!started.has(worker)) {
    started.add(worker);
    worker.run().catch((error: unknown) => {
      logger.error({ err: error, queue: worker.name }, 'Worker stopped');
    });
    return;
  }
  if (worker.isPaused()) await worker.resume();
}

async function applyState(
  next: Runtime,
  nextPaused: boolean,
  problems: string[],
): Promise<void> {
  const classifierReady = next.jev !== null || next.llm !== null;
  const classifying = !nextPaused && classifierReady;
  if (!classifying) await setRunning(classifyWorker, false);
  if (nextPaused)
    await Promise.all([
      setRunning(alertsWorker, false),
      setRunning(briefsWorker, false),
      setRunning(suggestionsWorker, false),
    ]);
  runtime = next;
  paused = nextPaused;
  if (classifying) await setRunning(classifyWorker, true);
  if (nextPaused) {
    logger.error(
      { revision, problems },
      'Stored settings cannot be read; polling, classification and delivery are paused until they are fixed',
    );
    return;
  }
  await Promise.all([
    setRunning(alertsWorker, true),
    setRunning(briefsWorker, true),
    setRunning(suggestionsWorker, true),
  ]);
  logger.info(
    {
      revision,
      classifier:
        next.jev?.classifier.model ?? next.llm?.provider.model ?? null,
      jev: next.jevStatus,
      llm: next.llmStatus,
    },
    classifierReady
      ? 'Settings applied; classification on'
      : 'Settings applied; classification is off and mentions wait until Jev or an LLM is configured',
  );
}

async function reloadRuntime(): Promise<void> {
  try {
    if (locked) return;
    if (!paused && (await settingsRevision(db, workspaceId)) === revision)
      return;
    const next = await effectiveConfig(db, process.env, workspaceId);
    if (
      next.status === 'import-required' ||
      next.status === 'operator-invalid'
    ) {
      if (!paused)
        await applyState(runtime, true, [
          next.status === 'import-required'
            ? IMPORT_REQUIRED
            : OPERATOR_SETTINGS_INVALID,
        ]);
      return;
    }
    const changed = next.revision !== revision || paused;
    ({ revision } = next);
    if (next.status !== 'ok') {
      if (!paused) await applyState(runtime, true, next.problems);
      return;
    }
    if (changed)
      await applyState(
        buildRuntime(
          db,
          next.config,
          next.limits,
          logger,
          packs,
          now,
          workspaceId,
          await networkPolicyRevision(db, workspaceId),
        ),
        false,
        [],
      );
  } catch (error) {
    logger.error({ err: error }, 'Settings refresh failed');
    if (!paused) await applyState(runtime, true, ['settings refresh failed']);
  }
}

async function currentRuntime(): Promise<Runtime> {
  const seen = runtime;
  networkRefreshing ??= refreshNetworkRuntime(
    db,
    workspaceId,
    seen,
    (networkRevision) =>
      buildRuntime(
        db,
        seen.config,
        seen.limits,
        logger,
        packs,
        now,
        workspaceId,
        networkRevision,
      ),
  )
    .then((next) => {
      if (runtime === seen) runtime = next;
    })
    .finally(() => {
      networkRefreshing = null;
    });
  await networkRefreshing;
  return runtime;
}

async function refreshRuntime(): Promise<void> {
  refreshing ??= reloadRuntime().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

await applyState(
  runtime,
  locked || loaded.status !== 'ok',
  locked
    ? ['ENCRYPTION_KEY is missing for saved secrets']
    : loaded.status === 'ok'
      ? []
      : loaded.problems,
);
await warnUnavailablePacks(db, packs, logger);
const scheduled = await syncSchedules(
  db,
  pollQueue,
  runtime.config,
  runtime.limits,
  now(),
);
await pollQueue.upsertJobScheduler(
  SYNC_SCHEDULER_ID,
  { every: config.SCHEDULE_SYNC_SECONDS * MS_PER_SECOND },
  { name: 'sync' },
);
logger.info({ scheduled }, 'Sources scheduled');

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
