import {
  schema,
  type BatchFamily,
  type Db,
  type DbTransaction,
} from '@openlisten/core';
import { and, eq } from 'drizzle-orm';
import type { ClaimSnapshot } from '../types.ts';

const { batchExecutions } = schema;

export async function readClaim(
  db: Db | DbTransaction,
  family: BatchFamily,
  batchId: string,
): Promise<ClaimSnapshot | null> {
  const [row] = await db
    .select({
      state: batchExecutions.state,
      generation: batchExecutions.generation,
      token: batchExecutions.token,
    })
    .from(batchExecutions)
    .where(
      and(
        eq(batchExecutions.family, family),
        eq(batchExecutions.batchId, batchId),
      ),
    );
  return row ?? null;
}
