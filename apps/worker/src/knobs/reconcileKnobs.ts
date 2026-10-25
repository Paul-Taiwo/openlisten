import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { loadPacks, adminConfig, type Config } from '@openlisten/core';

import {
  KNOBS_APPLIED_LOG,
  KNOBS_LOCK_MS,
  PACKS_UNAVAILABLE_LOG,
  RELEASE_LOCK_SCRIPT,
  RENEW_LOCK_MS_SCRIPT,
  SPIKE_CHECK_SCHEDULER_ID,
} from '../constants.ts';
import type { KnobsDeps, KnobsOutcome, SchedulerSpec } from '../types.ts';
import { fleetLimits } from './fleetLimits.ts';
import { schedulerSpecs } from './schedulerSpecs.ts';

async function reconcileScheduler(spec: SchedulerSpec): Promise<boolean> {
  const current = await spec.queue.getJobScheduler(spec.id);
  const opts =
    spec.attempts === null || spec.backoffMs === null
      ? {}
      : {
          attempts: spec.attempts,
          backoff: { type: 'exponential', delay: spec.backoffMs },
        };
  if (
    current?.every === spec.every &&
    isDeepStrictEqual(current.template?.opts ?? {}, opts)
  )
    return false;
  await spec.queue.upsertJobScheduler(
    spec.id,
    { every: spec.every },
    { name: spec.name, opts },
  );
  return true;
}

async function reconcileShared(
  deps: KnobsDeps,
  config: Config,
  owned: () => Promise<boolean>,
) {
  const limits = fleetLimits(config);
  let changed = 0;
  for (const [name, limit] of limits) {
    const queue = deps.queues[name];
    if ((await queue.getGlobalConcurrency()) === limit) continue;
    if (!(await owned())) return { changed, complete: false };
    await queue.setGlobalConcurrency(limit);
    changed += 1;
  }
  if (
    (await deps.queues.alerts.getJobScheduler(SPIKE_CHECK_SCHEDULER_ID)) !==
    undefined
  ) {
    if (!(await owned())) return { changed, complete: false };
    await deps.queues.alerts.removeJobScheduler(SPIKE_CHECK_SCHEDULER_ID);
    changed += 1;
  }
  for (const spec of schedulerSpecs(config, deps.queues)) {
    if (!(await owned())) return { changed, complete: false };
    if (await reconcileScheduler(spec)) changed += 1;
  }
  return { changed, complete: true };
}

export async function reconcileKnobs(deps: KnobsDeps): Promise<KnobsOutcome> {
  const token = randomUUID();
  const locked =
    (await deps.redis.set(deps.lockKey, token, 'PX', KNOBS_LOCK_MS, 'NX')) ===
    'OK';
  try {
    const adminConfigState = await adminConfig(deps.db, deps.env);
    if (adminConfigState.status !== 'ok') return { status: 'unavailable' };
    const { config } = adminConfigState;
    const owned = async () =>
      (await deps.redis.eval(
        RENEW_LOCK_MS_SCRIPT,
        1,
        deps.lockKey,
        token,
        KNOBS_LOCK_MS,
      )) === 1;
    const shared = locked
      ? await reconcileShared(deps, config, owned)
      : { changed: 0, complete: false };
    deps.workers.poll.concurrency = config.WORKER_POLL_CONCURRENCY;
    deps.workers.classify.concurrency = config.CLASSIFY_CONCURRENCY;
    const codes = config.REGION_PACKS.join(',');
    if (codes !== deps.packs.current.map((pack) => pack.id).join(',')) {
      await loadPacks(config.REGION_PACKS).then(
        (loaded) => {
          deps.packs.current = loaded;
        },
        (error: unknown) => {
          deps.logger.error({ err: error }, PACKS_UNAVAILABLE_LOG);
        },
      );
    }
    if (shared.changed > 0)
      deps.logger.info({ changed: shared.changed }, KNOBS_APPLIED_LOG);
    return {
      status: 'reconciled',
      shared: shared.complete,
      changed: shared.changed,
    };
  } finally {
    if (locked)
      await deps.redis.eval(RELEASE_LOCK_SCRIPT, 1, deps.lockKey, token);
  }
}
