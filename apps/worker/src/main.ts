import { parseArgs } from 'node:util';

import {
  INVALID_ARGS_EXIT_CODE,
  ROOT_ENV_PATH,
  createDb,
  loadNetworkPolicy,
  createLogger,
  loadPacks,
  createQueues,
  createRedis,
  leftoverEnvKeys,
  loadInfraEnv,
  runMigrations,
  runSetupCheck,
  runRecoveryCheck,
  runResetMail,
  runVerifyMail,
  recoverReservations,
  pruneReservations,
  pruneResetMail,
  RESET_MAIL_TICK_MS,
  RESET_MAIL_TIMEOUT_MS,
  adminConfig,
  expireDestinationIntents,
  pruneAbandonedEvidence,
  pruneFinishedRequests,
  pruneLinearPrevious,
  pruneRemovalEvidence,
  pruneRetainedGrants,
} from '@openlisten/core';
import {
  connectedLinearTransport,
  createManualLinearIssue,
  refreshLinearGrant,
  sendBrief,
  sendBriefEmail,
  sendResetEmail,
  sendVerifyEmail,
  OutputRejectedError,
  sendDigest,
  sendSpikeAlert,
  deleteDiscordWebhook,
} from '@openlisten/outputs';
import { Worker, type Queue } from 'bullmq';

import { processAlerts } from './alerts/processAlerts.ts';
import { processBriefs } from './briefs/processBriefs.ts';
import { processClassify } from './classify/processClassify.ts';
import {
  ENV_KEYS_IGNORED,
  FLEET_LIMITS_MISSING_LOG,
  ADMIN_SETTINGS_INVALID,
  REGISTRY_MAX_WORKSPACES,
  STARTUP_LIMIT_ATTEMPTS,
  STARTUP_LIMIT_DELAY_MS,
  DISPATCH_WORKSPACES_PER_TICK,
} from './constants.ts';
import { awaitFleetLimits } from './knobs/awaitFleetLimits.ts';
import { reconcileKnobs } from './knobs/reconcileKnobs.ts';
import type { DispatchFamily, KnobsDeps, PackHolder } from './types.ts';
import { dispatchAlerts } from './dispatch/dispatchAlerts.ts';
import { dispatchClassify } from './dispatch/dispatchClassify.ts';
import { alertsFamily } from './dispatch/alertsFamily.ts';
import { classifyFamily } from './dispatch/classifyFamily.ts';
import { rotateWorkspaces } from './dispatch/rotateWorkspaces.ts';
import { recoveryTargets } from './recovery/recoveryTargets.ts';
import { recoverBatches } from './recovery/recoverBatches.ts';
import { runProviderCleanup } from './cleanup/runProviderCleanup.ts';
import { pruneHistory } from './retention/pruneHistory.ts';
import { pruneUnverified } from './retention/pruneUnverified.ts';
import { pruneRetention } from './retention/pruneRetention.ts';
import { pauseIdleWorkspaces } from './retention/pauseIdleWorkspaces.ts';
import { purgeDeletedProjects } from './retention/purgeDeletedProjects.ts';
import { purgeDeletedWorkspaces } from './retention/purgeDeletedWorkspaces.ts';
import { pruneOutstanding } from './retention/pruneOutstanding.ts';
import { createProcessorDeps } from './runtime/createProcessorDeps.ts';
import { createRuntimeRegistry } from './runtime/createRuntimeRegistry.ts';
import { warnUnavailablePacks } from './packs/warnUnavailablePacks.ts';
import { processPoll } from './polling/processPoll.ts';
import { syncSchedules } from './polling/syncSchedules.ts';
import { processSpikes } from './spikes/processSpikes.ts';
import { processSuggestions } from './suggestions/processSuggestions.ts';
import { singleFlight } from './sync/singleFlight.ts';
import { createResetMailLoop } from './accounts/createResetMailLoop.ts';
import { infraArgsSchema } from './schemas.ts';

const args = (() => {
  try {
    return infraArgsSchema.safeParse(
      parseArgs({
        options: { 'infra-env': { type: 'string', default: ROOT_ENV_PATH } },
        strict: true,
        allowPositionals: false,
      }).values,
    );
  } catch {
    return null;
  }
})();
if (!args?.success) {
  createLogger({ name: 'worker' }).fatal(
    'Pass at most --infra-env <path>. The worker did not start.',
  );
  process.exit(INVALID_ARGS_EXIT_CODE);
}
const infra = await loadInfraEnv(args.data['infra-env'], process.env);
if (infra.status === 'refused') {
  createLogger({ name: 'worker' }).fatal(
    `${infra.reason}. The worker did not start.`,
  );
  process.exit(1);
}
const bootstrap = infra.config;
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
await runSetupCheck(db, process.env, logger, now());
await runRecoveryCheck(db, process.env, logger, now());
const adminConfigState = await adminConfig(db, process.env);
if (adminConfigState.status !== 'ok') {
  logger.fatal(ADMIN_SETTINGS_INVALID);
  process.exit(1);
}
const { config } = adminConfigState;
const ignored = leftoverEnvKeys(process.env);
if (ignored.length > 0) logger.warn({ keys: ignored }, ENV_KEYS_IGNORED);
const loaded = await loadPacks(config.REGION_PACKS).catch((error: unknown) => {
  logger.fatal({ err: error }, String(error));
  process.exit(1);
});
const packs: PackHolder = { current: loaded };
logger.info({ packs: loaded.map((pack) => pack.id) }, 'Region packs loaded');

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
const outputs = {
  sendDigest,
  createLinearIssue: createManualLinearIssue,
  connectedLinearTransport,
  refreshLinearGrant,
  sendSpikeAlert,
  sendBrief,
  sendBriefEmail,
};
const adminSettingsState = { available: true };
const contended = new Set<string>();
const processors = createProcessorDeps({
  appUrl: config.APP_URL,
  db,
  redis,
  queues,
  registry,
  outputs,
  logger,
  now,
  prefix: bootstrap.QUEUE_PREFIX,
  contended,
});

async function controlPass() {
  contended.clear();
  const adminConfigState = await adminConfig(db, process.env);
  if (adminConfigState.status !== 'ok') {
    if (adminSettingsState.available) logger.error(ADMIN_SETTINGS_INVALID);
    adminSettingsState.available = false;
    return { status: 'admin-unavailable' };
  }
  adminSettingsState.available = true;
  await reconcileKnobs(knobs);
  await pauseIdleWorkspaces(db, now());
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
  for (const workspaceId of await recoveryTargets(
    db,
    redis,
    bootstrap.QUEUE_PREFIX,
    served,
  ))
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
  await pruneUnverified(db, now());
  await pruneRetention(db, now());
  await purgeDeletedWorkspaces(db, logger);
  await purgeDeletedProjects(db, logger);
  await expireDestinationIntents(db, process.env, now());
  await pruneLinearPrevious(db, now());
  await pruneAbandonedEvidence(db);
  await pruneRemovalEvidence(db);
  await pruneRetainedGrants(db, process.env);
  await pruneFinishedRequests(db);
  await pruneResetMail(db, now());
  await recoverReservations(db, logger);
  await pruneReservations(db, now());
  await runProviderCleanup({
    db,
    env: process.env,
    now,
    logger,
    deleteWebhook: deleteDiscordWebhook,
  });
  const [scheduled] = await Promise.all([
    syncSchedules(db, pollQueue, registry, now(), logger),
    dispatchClassify(
      db,
      queues.classify,
      adminConfigState.config,
      now,
      classifying.filter((workspaceId) => served.has(workspaceId)),
    ),
    dispatchAlerts(
      db,
      queues.alerts,
      adminConfigState.config,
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
  processPoll(processors, syncTick),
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
  processClassify(processors),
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

const alertsWorker = new Worker(queues.alerts.name, processAlerts(processors), {
  ...queueConnection,
  autorun: false,
});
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

const spikesWorker = new Worker(queues.spikes.name, processSpikes(processors), {
  ...queueConnection,
  autorun: false,
});
spikesWorker.on('failed', (job, error) => {
  logger.error({ err: error, jobId: job?.id }, 'Spike job failed');
});
spikesWorker.on('error', (error) => {
  logger.error({ err: error }, 'Spike worker error');
});

const briefsWorker = new Worker(queues.briefs.name, processBriefs(processors), {
  ...queueConnection,
  autorun: false,
});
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
  processSuggestions(processors),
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

const accountMailOptions = {
  timeoutMs: RESET_MAIL_TIMEOUT_MS,
  network: {
    scope: { kind: 'admin' as const },
    loadPolicy: () => loadNetworkPolicy(db, { kind: 'admin' }),
  },
};
const resetMail = createResetMailLoop(
  async () => {
    const shared = {
      db,
      key: bootstrap.ENCRYPTION_KEY,
      appUrl: config.APP_URL,
      now,
      logger,
    };
    await runResetMail({
      ...shared,
      send: (smtp, mail) =>
        sendResetEmail(
          { ...smtp, user: smtp.user, to: [mail.to] },
          mail,
          accountMailOptions,
        ),
    });
    await runVerifyMail({
      ...shared,
      send: (smtp, mail) =>
        sendVerifyEmail(
          { ...smtp, user: smtp.user, to: [mail.to] },
          mail,
          accountMailOptions,
        ),
      rejected: (error) => error instanceof OutputRejectedError,
    });
  },
  logger,
  RESET_MAIL_TICK_MS,
);

const shutdown = async () => {
  logger.info('Shutting down');
  await resetMail.stop();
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
