import { setTimeout as sleep } from 'node:timers/promises';

import { adminConfig } from '@openlisten/core';

import type { KnobsDeps, StartupPolicy } from '../types.ts';
import { fleetLimits } from './fleetLimits.ts';
import { reconcileKnobs } from './reconcileKnobs.ts';

export async function awaitFleetLimits(
  deps: KnobsDeps,
  policy: StartupPolicy,
): Promise<boolean> {
  for (let attempt = 0; attempt < policy.attempts; attempt += 1) {
    await reconcileKnobs(deps);
    const adminConfigState = await adminConfig(deps.db, deps.env);
    if (adminConfigState.status === 'ok') {
      const installed = await Promise.all(
        fleetLimits(adminConfigState.config).map(
          async ([name, limit]) =>
            (await deps.queues[name].getGlobalConcurrency()) === limit,
        ),
      );
      if (installed.every(Boolean)) return true;
    }
    await sleep(policy.delayMs);
  }
  return false;
}
