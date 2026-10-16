import { schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import {
  OCCURRENCE_SEPARATOR,
  OUTSTANDING_PRUNED_LOG,
  PRUNE_SCAN_KEYS,
  RUNNING_JOB_STATES,
} from '../constants.ts';
import { outstandingKeySchema } from '../schemas.ts';
import type { PruneDeps } from '../types.ts';

const { workspaces } = schema;

export async function pruneOutstanding(deps: PruneDeps): Promise<number> {
  const { db, redis, prefix, queues, logger } = deps;
  const cursorKey = `${prefix}:outstanding-scan`;
  const pendingKey = `${prefix}:outstanding-scan-pending`;
  if ((await redis.scard(pendingKey)) === 0) {
    const [next, keys] = await redis.scan(
      (await redis.get(cursorKey)) ?? '0',
      'MATCH',
      `${prefix}:outstanding:*`,
      'COUNT',
      PRUNE_SCAN_KEYS,
    );
    if (keys.length > 0) await redis.sadd(pendingKey, ...keys);
    await redis.set(cursorKey, next);
  }
  let pruned = 0;
  for (const key of await redis.spop(pendingKey, PRUNE_SCAN_KEYS)) {
    const [family, workspaceId] = key
      .slice(`${prefix}:outstanding:`.length)
      .split(':');
    const parsed = outstandingKeySchema.safeParse({ family, workspaceId });
    if (!parsed.success) continue;
    const { family: owner, workspaceId: id } = parsed.data;
    const [exists] = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.id, id));
    if (exists !== undefined) continue;
    const occurrences = Object.values(await redis.hgetall(key)).flatMap(
      (value) => value.split(OCCURRENCE_SEPARATOR).slice(0, 1),
    );
    const states = await Promise.all(
      occurrences.map((occurrence) => queues[owner].getJobState(occurrence)),
    );
    if (states.some((state) => RUNNING_JOB_STATES.includes(state))) continue;
    await redis.del(
      key,
      `${prefix}:tick-cursor:${owner}:${id}`,
      `${prefix}:recovery-cursor:classify:${id}`,
      `${prefix}:recovery-cursor:alerts:${id}`,
    );
    logger.info({ workspaceId: id, family: owner }, OUTSTANDING_PRUNED_LOG);
    pruned += 1;
  }
  return pruned;
}
