import type { Config, Db } from '@openlisten/core';
import type { Queue } from 'bullmq';

import { alertsFamily } from './alertsFamily.ts';
import { dispatchBatches } from './dispatchBatches.ts';

export function dispatchAlerts(
  db: Db,
  queue: Queue,
  config: Config,
  now: () => Date,
  workspaces: string[],
): Promise<number> {
  return dispatchBatches(db, queue, config, now, alertsFamily, workspaces);
}
