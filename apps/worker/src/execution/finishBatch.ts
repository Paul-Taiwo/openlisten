import { schema, type Db } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { lockDispatch } from '../locks/lockDispatch.ts';
import type { BatchClaim, ExecutionEnd, Transaction } from '../types.ts';

const { batchExecutions } = schema;

export async function finishBatch(
  db: Db,
  claim: BatchClaim,
  workspaceId: string,
  end: ExecutionEnd,
  writes: (tx: Transaction) => Promise<void>,
  now: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockDispatch(tx, claim.family, workspaceId);
    const [current] = await tx
      .select({ token: batchExecutions.token, state: batchExecutions.state })
      .from(batchExecutions)
      .where(
        and(
          eq(batchExecutions.family, claim.family),
          eq(batchExecutions.batchId, claim.batchId),
        ),
      )
      .for('update');
    if (current?.token !== claim.token || current.state !== 'running')
      return false;
    await writes(tx);
    await tx
      .update(batchExecutions)
      .set({ state: end, updatedAt: now })
      .where(
        and(
          eq(batchExecutions.family, claim.family),
          eq(batchExecutions.batchId, claim.batchId),
          eq(batchExecutions.token, claim.token),
        ),
      );
    return true;
  });
}
