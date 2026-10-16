import { randomUUID } from 'node:crypto';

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
  type Project,
  type QueueName,
} from '@openlisten/core';
import {
  createLinearIssue,
  sendBrief,
  sendBriefEmail,
  sendDigest,
  sendSpikeAlert,
} from '@openlisten/outputs';
import { Worker, type Job, type Queue } from 'bullmq';
import { z } from 'zod';

import { alertsJob } from './alerts/alertsJob.ts';
import { classifyJob } from './classify/classifyJob.ts';
import {
  ENV_KEYS_IGNORED,
  IMPORT_REQUIRED,
  MS_PER_SECOND,
  FIXED_QUEUE_CONCURRENCY,
  FLEET_LIMITS_MISSING_LOG,
  OPERATOR_SETTINGS_INVALID,
  REGISTRY_MAX_WORKSPACES,
  RENEWALS_PER_LEASE,
  BRIEF_BUILD_JOB,
  BRIEF_DELIVERY_RETRY_LOG,
  BRIEFS_JOB,
  SPIKE_CHECK_JOB,
  STARTUP_LIMIT_ATTEMPTS,
  STARTUP_LIMIT_DELAY_MS,
  SPIKE_DELIVERY_RETRY_LOG,
  SPIKE_PROJECT_JOB,
  SUGGEST_DISPATCH_JOB,
  DISPATCH_WORKSPACES_PER_TICK,
  WORKSPACE_CONTENDED_LOG,
} from './constants.ts';
import { runWithLease } from './fairness/runWithLease.ts';
import { deferBlocked } from './runtime/deferBlocked.ts';
import { finalAttempt } from './runtime/finalAttempt.ts';
import { jobJev } from './runtime/jobJev.ts';
import { jobLlm } from './runtime/jobLlm.ts';
import { awaitFleetLimits } from './knobs/awaitFleetLimits.ts';
import { reconcileKnobs } from './knobs/reconcileKnobs.ts';
import { occurrenceIdentity } from './project-jobs/occurrenceIdentity.ts';
import { runProjectJob } from './project-jobs/runProjectJob.ts';
import { scheduleProjectJobs } from './project-jobs/scheduleProjectJobs.ts';
import type {
  BriefPeriod,
  ProjectExecution,
  DispatchFamily,
  KnobsDeps,
  LeaseRun,
  PackHolder,
  ProjectControl,
  ProjectJobFamily,
  ProjectJobDeps,
  Runtime,
} from './types.ts';
import { discoverSuggestions } from './suggestions/discoverSuggestions.ts';
import { planSuggestionJobs } from './suggestions/planSuggestionJobs.ts';
import { planBriefJobs } from './briefs/planBriefJobs.ts';
import { runBriefProject } from './briefs/runBriefProject.ts';
import { runSpikeProject } from './spikes/runSpikeProject.ts';
import { dispatchAlerts } from './dispatch/dispatchAlerts.ts';
import { dispatchClassify } from './dispatch/dispatchClassify.ts';
import { pollSource } from './polling/pollSource.ts';
import { releaseAlertsBatch } from './dispatch/releaseAlertsBatch.ts';
import { alertsFamily } from './dispatch/alertsFamily.ts';
import { classifyFamily } from './dispatch/classifyFamily.ts';
import { rotateWorkspaces } from './dispatch/rotateWorkspaces.ts';
import { recoverBatches } from './recovery/recoverBatches.ts';
import { pruneHistory } from './retention/pruneHistory.ts';
import { pruneOutstanding } from './retention/pruneOutstanding.ts';
import { releaseClassifyBatch } from './dispatch/releaseClassifyBatch.ts';
import { createRuntimeRegistry } from './runtime/createRuntimeRegistry.ts';
import { settleAdmission } from './runtime/settleAdmission.ts';
import {
  briefBuildJobSchema,
  mentionBatchJobSchema,
  pollJobSchema,
  projectJobSchema,
  spikeProjectJobSchema,
} from './schemas.ts';
import { warnUnavailablePacks } from './packs/warnUnavailablePacks.ts';
import { syncSchedules } from './polling/syncSchedules.ts';
import { singleFlight } from './sync/singleFlight.ts';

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
const loaded = await loadPacks(config.REGION_PACKS).catch((error: unknown) => {
  logger.fatal({ err: error }, String(error));
  process.exit(1);
});
const packs: PackHolder = { current: loaded };
logger.info({ packs: loaded.map((pack) => pack.id) }, 'Region packs loaded');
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
  maxWorkspaces: REGISTRY_MAX_WORKSPACES,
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
const operatorState = { available: true };
const contended = new Set<string>();
const leaseRun = (
  queue: QueueName,
  runtime: Runtime,
  queueLimit: number,
  job: Job,
  token: string | undefined,
): LeaseRun => {
  const leaseMs = runtime.config.POLL_LOCK_SECONDS * MS_PER_SECOND;
  return {
    redis,
    request: {
      key: `${bootstrap.QUEUE_PREFIX}:inflight:${queue}:${runtime.workspaceId}`,
      limit: Math.min(runtime.config.WORKER_WORKSPACE_CONCURRENCY, queueLimit),
      leaseMs,
      renewEveryMs: leaseMs / RENEWALS_PER_LEASE,
    },
    job,
    token,
    now: now(),
    onContended() {
      const scope = `${queue}:${runtime.workspaceId}`;
      if (contended.has(scope)) return;
      contended.add(scope);
      logger.info(
        { queue, workspaceId: runtime.workspaceId },
        WORKSPACE_CONTENDED_LOG,
      );
    },
  };
};

const projectControl = async (): Promise<ProjectControl> => ({
  db,
  redis,
  prefix: bootstrap.QUEUE_PREFIX,
  runtimes: await registry.ready(),
  now: now(),
});
const projectJobs: ProjectJobDeps = {
  db,
  redis,
  prefix: bootstrap.QUEUE_PREFIX,
  registry,
  now,
  logger,
  lease: (queue, runtime, job, token) =>
    leaseRun(queue, runtime, FIXED_QUEUE_CONCURRENCY, job, token),
};
const briefsLogger = logger.child({ module: 'briefs' });
const spikesLogger = logger.child({ module: 'spikes' });
const briefWork = async (
  runtime: Runtime,
  project: Project,
  period: BriefPeriod | null,
  execution: ProjectExecution,
) => {
  const { signal } = execution;
  const outcome = await runBriefProject(
    {
      db,
      redis,
      outputs,
      logger: briefsLogger,
      now,
      llm: jobLlm(runtime, signal, execution.requested),
      config: runtime.config,
      limits: runtime.limits,
      signal,
      onRequest: execution.requested,
    },
    project,
    period,
  );
  if (outcome.retry !== null)
    briefsLogger.warn(
      { err: outcome.retry, projectId: project.id },
      BRIEF_DELIVERY_RETRY_LOG,
    );
  return {
    executed:
      period === null
        ? outcome.sent > 0 && outcome.retry === null
        : outcome.built > 0,
    result: {
      built: outcome.built,
      sent: outcome.sent,
      failed: outcome.failed,
    },
  };
};
const briefFamily: ProjectJobFamily = {
  name: 'briefs',
  queue: queues.briefs,
  plan: (project, runtime, at) =>
    planBriefJobs({ db, config: runtime.config }, project, at),
};
const spikeFamily: ProjectJobFamily = {
  name: 'spikes',
  queue: queues.spikes,
  plan: (project, runtime, at) =>
    Promise.resolve([
      {
        kind: 'spike',
        identity: occurrenceIdentity('spike', project.id),
        name: SPIKE_PROJECT_JOB,
        data: { observedAt: at.toISOString() },
      },
    ]),
};
const suggestionFamily: ProjectJobFamily = {
  name: 'suggestions',
  queue: queues.suggestions,
  plan: (project, runtime, at) =>
    Promise.resolve(planSuggestionJobs(project, at)),
};

async function controlPass() {
  contended.clear();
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
  await reconcileKnobs(knobs);
  const ready = await registry.ready();
  const workspaces = ready.map((runtime) => runtime.workspaceId);
  const classifying = ready
    .filter((runtime) => runtime.llm !== null || runtime.jev !== null)
    .map((runtime) => runtime.workspaceId);
  const served = new Set(
    await rotateWorkspaces(
      redis,
      `${bootstrap.QUEUE_PREFIX}:dispatch-cursor`,
      workspaces,
      DISPATCH_WORKSPACES_PER_TICK,
    ),
  );
  const recoverable: [DispatchFamily, Queue][] = [
    [classifyFamily, queues.classify],
    [alertsFamily, queues.alerts],
  ];
  for (const workspaceId of served)
    for (const [family, queue] of recoverable)
      await recoverBatches({
        db,
        redis,
        prefix: bootstrap.QUEUE_PREFIX,
        queue,
        family,
        workspaceId,
        now: now(),
        logger,
      });
  await pruneOutstanding({
    db,
    redis,
    prefix: bootstrap.QUEUE_PREFIX,
    queues: {
      briefs: queues.briefs,
      spikes: queues.spikes,
      suggestions: queues.suggestions,
    },
    logger,
  });
  await pruneHistory(db, now());
  const [scheduled] = await Promise.all([
    syncSchedules(db, pollQueue, registry, now(), logger),
    dispatchClassify(
      db,
      queues.classify,
      operator.config,
      now,
      classifying.filter((workspaceId) => served.has(workspaceId)),
    ),
    dispatchAlerts(
      db,
      queues.alerts,
      operator.config,
      now,
      workspaces.filter((workspaceId) => served.has(workspaceId)),
    ),
    warnUnavailablePacks(db, packs.current, logger),
  ]);
  return { status: 'synced', scheduled, workspaces: workspaces.length };
}
const syncTick = singleFlight(controlPass);

const pollWorker = new Worker(
  pollQueue.name,
  async (job, token) => {
    if (job.name === 'sync') return syncTick();
    const { sourceId } = pollJobSchema.parse(job.data);
    const admission = await registry.forSource(sourceId);
    if (admission.kind !== 'run')
      return { status: admission.kind === 'skip' ? 'skipped' : 'paused' };
    const { runtime } = admission;
    const run = leaseRun(
      'poll-source',
      runtime,
      runtime.config.WORKER_POLL_CONCURRENCY,
      job,
      token,
    );
    return runWithLease(run, (signal) =>
      pollSource(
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
          signal,
        },
        sourceId,
      ),
    );
  },
  {
    ...queueConnection,
    concurrency: config.WORKER_POLL_CONCURRENCY,
    autorun: false,
  },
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
    const run = leaseRun(
      'classify',
      runtime,
      runtime.config.CLASSIFY_CONCURRENCY,
      job,
      token,
    );
    const outcome = await runWithLease(run, (signal) =>
      classifyJob(
        {
          workspaceId: runtime.workspaceId,
          db,
          redis,
          alertsQueue: queues.alerts,
          llm: jobLlm(runtime, signal),
          jev: jobJev(runtime, signal),
          packs: runtime.packs,
          config: runtime.config,
          limits: runtime.limits,
          logger: classifyLogger,
          now,
          signal,
        },
        batchId,
        batch,
        { token: randomUUID(), final: finalAttempt(job) },
      ),
    );
    if ('status' in outcome && outcome.status === 'blocked')
      return deferBlocked(job, token, now());
    return outcome;
  },
  {
    ...queueConnection,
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
  async (job, token) => {
    if (job.name === SPIKE_CHECK_JOB) return { status: 'retired' };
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
    const { runtime } = admission;
    const run = leaseRun(
      'alerts',
      runtime,
      FIXED_QUEUE_CONCURRENCY,
      job,
      token,
    );
    const outcome = await runWithLease(run, (signal) =>
      alertsJob(
        {
          db,
          outputs,
          config: runtime.config,
          logger: alertsLogger,
          now,
          signal,
        },
        batchId,
        batch,
        { token: randomUUID(), final: finalAttempt(job) },
      ),
    );
    if ('status' in outcome && outcome.status === 'blocked')
      return deferBlocked(job, token, now());
    return outcome;
  },
  { ...queueConnection, autorun: false },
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

const spikesWorker = new Worker(
  queues.spikes.name,
  async (job, token) => {
    if (job.name === SPIKE_CHECK_JOB)
      return scheduleProjectJobs(await projectControl(), spikeFamily);
    const { projectId, observedAt } = spikeProjectJobSchema.parse(job.data);
    return runProjectJob(
      projectJobs,
      job,
      token,
      {
        family: 'spikes',
        queue: 'spikes',
        kind: 'spike',
        projectId,
      },
      async (runtime, project, execution) => {
        const outcome = await runSpikeProject(
          {
            db,
            outputs,
            logger: spikesLogger,
            now,
            packs: runtime.packs,
            config: runtime.config,
            limits: runtime.limits,
            signal: execution.signal,
            onRequest: execution.requested,
          },
          project,
          observedAt,
        );
        if (outcome.retry !== null)
          spikesLogger.warn(
            { err: outcome.retry, projectId },
            SPIKE_DELIVERY_RETRY_LOG,
          );
        return {
          executed: true,
          result: {
            detected: outcome.detected,
            sent: outcome.sent,
            failed: outcome.failed,
          },
        };
      },
    );
  },
  { ...queueConnection, autorun: false },
);
spikesWorker.on('failed', (job, error) => {
  logger.error({ err: error, jobId: job?.id }, 'Spike job failed');
});
spikesWorker.on('error', (error) => {
  logger.error({ err: error }, 'Spike worker error');
});

const briefsWorker = new Worker(
  queues.briefs.name,
  async (job, token) => {
    if (job.name === BRIEFS_JOB)
      return scheduleProjectJobs(await projectControl(), briefFamily);
    if (job.name === BRIEF_BUILD_JOB) {
      const { projectId, period } = briefBuildJobSchema.parse(job.data);
      return runProjectJob(
        projectJobs,
        job,
        token,
        {
          family: 'briefs',
          queue: 'briefs',
          kind: 'build',
          projectId,
        },
        (runtime, project, execution) =>
          briefWork(runtime, project, period, execution),
      );
    }
    const { projectId } = projectJobSchema.parse(job.data);
    return runProjectJob(
      projectJobs,
      job,
      token,
      {
        family: 'briefs',
        queue: 'briefs',
        kind: 'deliver',
        projectId,
      },
      (runtime, project, execution) =>
        briefWork(runtime, project, null, execution),
    );
  },
  { ...queueConnection, autorun: false },
);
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
    if (job.name === SUGGEST_DISPATCH_JOB)
      return scheduleProjectJobs(await projectControl(), suggestionFamily);
    const { projectId } = projectJobSchema.parse(job.data);
    return runProjectJob(
      projectJobs,
      job,
      token,
      {
        family: 'suggestions',
        queue: 'suggestions',
        kind: 'suggest',
        projectId,
      },
      async (runtime, project, execution) => {
        const outcome = await discoverSuggestions(
          {
            db,
            redis,
            llm: jobLlm(runtime, execution.signal, execution.requested),
            config: runtime.config,
            limits: runtime.limits,
            logger: logger.child({ module: 'suggestions' }),
            now,
          },
          projectId,
        );
        return {
          executed: outcome === 'suggested' || outcome === 'nothing-new',
          result: outcome,
        };
      },
    );
  },
  { ...queueConnection, autorun: false },
);
suggestionsWorker.on('failed', (job, error) => {
  logger.error({ err: error, jobId: job?.id }, 'Suggestion job failed');
});
suggestionsWorker.on('error', (error) => {
  logger.error({ err: error }, 'Suggestion worker error');
});

const knobs: KnobsDeps = {
  db,
  env: process.env,
  redis,
  lockKey: `${bootstrap.QUEUE_PREFIX}:knobs-lock`,
  queues,
  workers: { poll: pollWorker, classify: classifyWorker },
  packs,
  logger,
};
if (
  !(await awaitFleetLimits(knobs, {
    attempts: STARTUP_LIMIT_ATTEMPTS,
    delayMs: STARTUP_LIMIT_DELAY_MS,
  }))
) {
  logger.fatal(FLEET_LIMITS_MISSING_LOG);
  process.exit(1);
}
await warnUnavailablePacks(db, packs.current, logger);
const synced = await syncTick();
logger.info(synced, 'Sources scheduled');
for (const worker of [
  pollWorker,
  classifyWorker,
  alertsWorker,
  spikesWorker,
  briefsWorker,
  suggestionsWorker,
])
  worker.run().catch((error: unknown) => {
    logger.error({ err: error, queue: worker.name }, 'Worker stopped');
  });

const shutdown = async () => {
  logger.info('Shutting down');
  await pollWorker.close();
  await classifyWorker.close();
  await alertsWorker.close();
  await spikesWorker.close();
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
