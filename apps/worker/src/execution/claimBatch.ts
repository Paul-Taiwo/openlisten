import { schema, type Db } from '@openlisten/core';
import { and, eq, inArray, isNull, not } from 'drizzle-orm';

import { lockDispatch } from '../locks/lockDispatch.ts';
import type { BatchClaim, BatchClaimOutcome, ClaimRequest } from '../types.ts';

const { batchExecutions, mentions } = schema;

export async function claimBatch(
  db: Db,
  request: ClaimRequest,
): Promise<BatchClaimOutcome> {
  const { family, batchId, projectId, mentionIds, workspaceId, token, now } =
    request;
  return db.transaction(async (tx) => {
    await lockDispatch(tx, family.name, workspaceId);
    const owned = await tx
      .select({ id: mentions.id })
      .from(mentions)
      .where(
        and(
          inArray(mentions.id, mentionIds),
          eq(mentions.projectId, projectId),
          eq(family.batchId, batchId),
          isNull(family.heldAt),
          not(family.terminal),
        ),
      );
    if (owned.length === 0) return { status: 'stale' };
    const [current] = await tx
      .select()
      .from(batchExecutions)
      .where(
        and(
          eq(batchExecutions.family, family.name),
          eq(batchExecutions.batchId, batchId),
        ),
      )
      .for('update');
    if (current?.state === 'running' || current?.state === 'uncertain')
      return { status: 'blocked' };
    const claim: BatchClaim = { family: family.name, batchId, token };
    await tx
      .insert(batchExecutions)
      .values({
        family: family.name,
        batchId,
        projectId,
        generation: 1,
        token,
        state: 'running',
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [batchExecutions.family, batchExecutions.batchId],
        set: {
          generation: (current?.generation ?? 0) + 1,
          token,
          state: 'running',
          updatedAt: now,
        },
      });
    return { status: 'claimed', claim, owned: owned.map(({ id }) => id) };
  });
}
