import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

import { schema } from '@openlisten/core';
import {
  and,
  asc,
  eq,
  gte,
  isNotNull,
  isNull,
  lt,
  min,
  not,
  sql,
} from 'drizzle-orm';

import {
  MAX_BATCH_FAILURES,
  RECOVERY_BATCHES_PER_WORKSPACE,
  RECOVERY_CLAIMED_LOG,
  RECOVERY_SCAN_AFTER_MS,
  RECOVERY_STATE_BUDGET_MS,
  RUNNING_JOB_STATES,
} from '../constants.ts';
import { lockDispatch } from '../locks/lockDispatch.ts';
import type { ClaimSnapshot, RecoveryDeps } from '../types.ts';
import { readClaim } from './readClaim.ts';

const { batchExecutions, mentions, projects } = schema;

export async function recoverBatches(deps: RecoveryDeps): Promise<number> {
  const { db, redis, prefix, queue, family, workspaceId, now, logger } = deps;
  const cursorKey = `${prefix}:recovery-cursor:${family.name}:${workspaceId}`;
  const cursor = await redis.get(cursorKey);
  const inWorkspace = sql`${mentions.projectId} in (select ${projects.id} from ${projects} where ${projects.workspaceId} = ${workspaceId})`;
  const queued = min(family.queuedAt);
  const candidates = await db
    .select({ batchId: family.batchId, queuedAt: queued })
    .from(mentions)
    .where(
      and(
        inWorkspace,
        isNotNull(family.batchId),
        isNotNull(family.queuedAt),
        lt(family.queuedAt, new Date(now.getTime() - RECOVERY_SCAN_AFTER_MS)),
        not(family.terminal),
        isNull(family.heldAt),
        cursor === null ? undefined : sql`${family.batchId}::text > ${cursor}`,
      ),
    )
    .groupBy(family.batchId)
    .orderBy(asc(family.batchId))
    .limit(RECOVERY_BATCHES_PER_WORKSPACE);
  if (candidates.length < RECOVERY_BATCHES_PER_WORKSPACE)
    await redis.del(cursorKey);

  const deadline = Date.now() + RECOVERY_STATE_BUDGET_MS;
  const observed: { batchId: string; claim: ClaimSnapshot | null }[] = [];
  let last: string | null = null;
  for (const { batchId } of candidates) {
    const remaining = deadline - Date.now();
    if (batchId === null || remaining <= 0) break;
    const claim = await readClaim(db, family.name, batchId);
    const state = await Promise.race([
      queue.getJobState(batchId),
      sleep(remaining).then(() => 'timeout'),
    ]);
    if (state === 'timeout') break;
    last = batchId;
    if (RUNNING_JOB_STATES.includes(state)) continue;
    observed.push({ batchId, claim });
  }
  if (last !== null && candidates.length === RECOVERY_BATCHES_PER_WORKSPACE)
    await redis.set(cursorKey, last);
  if (observed.length === 0) return 0;

  let recovered = 0;
  await db.transaction(async (tx) => {
    await lockDispatch(tx, family.name, workspaceId);
    for (const { batchId, claim } of observed) {
      const current = await readClaim(tx, family.name, batchId);
      if (!isDeepStrictEqual(current, claim)) continue;
      const owned = and(
        eq(family.batchId, batchId),
        not(family.terminal),
        isNull(family.heldAt),
        inWorkspace,
      );
      if (current?.state === 'uncertain') continue;
      if (current?.state === 'running') {
        await tx
          .update(batchExecutions)
          .set({ state: 'uncertain', updatedAt: now })
          .where(
            and(
              eq(batchExecutions.family, family.name),
              eq(batchExecutions.batchId, batchId),
              eq(batchExecutions.token, current.token),
            ),
          );
        await tx
          .update(mentions)
          .set(family.hold('uncertain', now))
          .where(owned);
        logger.warn(
          { workspaceId, family: family.name, batchId, outcome: 'uncertain' },
          RECOVERY_CLAIMED_LOG,
        );
        recovered += 1;
        continue;
      }
      const quarantined = await tx
        .update(mentions)
        .set(family.hold('quarantined', now))
        .where(and(owned, gte(family.failures, MAX_BATCH_FAILURES)))
        .returning({ id: mentions.id });
      const released = await tx
        .update(mentions)
        .set(family.release())
        .where(owned)
        .returning({ id: mentions.id });
      logger.info(
        {
          workspaceId,
          family: family.name,
          batchId,
          released: released.length,
          quarantined: quarantined.length,
        },
        RECOVERY_CLAIMED_LOG,
      );
      recovered += 1;
    }
  });
  return recovered;
}
