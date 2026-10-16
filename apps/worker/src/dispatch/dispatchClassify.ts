import type { Config, Db } from '@openlisten/core';
import type { Queue } from 'bullmq';

import { classifyFamily } from './classifyFamily.ts';
import { dispatchBatches } from './dispatchBatches.ts';

export function dispatchClassify(
  db: Db,
  queue: Queue,
  config: Config,
  now: () => Date,
  workspaces: string[],
): Promise<number> {
  return dispatchBatches(db, queue, config, now, classifyFamily, workspaces);
}
