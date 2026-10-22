import { and, eq, or, sql } from 'drizzle-orm';

import {
  DESTINATION_CONNECTION_LOCK_PREFIX,
  LINEAR_GRANT_REJECTED_STATUS,
} from '../constants.ts';
import { destinationRequests } from '../db/schema.ts';
import { markNeedsReconnect } from '../routes/markNeedsReconnect.ts';
import { linearReceiptSchema } from '../schemas.ts';
import type {
  Db,
  DbTransaction,
  LinearFinish,
  LinearPermit,
  LinearReceipt,
} from '../types.ts';

export async function finishLinearRequest(
  db: Db,
  permit: LinearPermit,
  receipt: LinearReceipt,
  record: ((tx: DbTransaction) => Promise<'recorded' | 'fenced'>) | null,
): Promise<LinearFinish> {
  const parsed = linearReceiptSchema.parse(receipt);
  if (parsed.operation !== permit.operation)
    throw new Error('Receipt operation does not match the request');
  const state = parsed.outcome === 'unknown' ? 'uncertain' : 'finished';
  if (state === 'uncertain' && record !== null)
    throw new Error('An uncertain request has no accounting to record');
  return db.transaction(async (tx): Promise<LinearFinish> => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${DESTINATION_CONNECTION_LOCK_PREFIX + permit.connectionId}, 0))`,
    );
    const [updated] = await tx
      .update(destinationRequests)
      .set({
        state,
        finishedAt: state === 'finished' ? sql`clock_timestamp()` : null,
        result: { receipt: parsed, accounting: 'none' },
      })
      .where(
        and(
          eq(destinationRequests.id, permit.requestId),
          eq(destinationRequests.owner, permit.owner),
          eq(destinationRequests.connectionId, permit.connectionId),
          eq(destinationRequests.generation, permit.generation),
          eq(destinationRequests.operation, permit.operation),
          state === 'finished'
            ? or(
                eq(destinationRequests.state, 'running'),
                eq(destinationRequests.state, 'uncertain'),
              )
            : eq(destinationRequests.state, 'running'),
        ),
      )
      .returning({ id: destinationRequests.id });
    if (updated === undefined) return 'lost';
    if (state === 'uncertain') return 'uncertain';
    if (
      (parsed.outcome === 'rejected' || parsed.outcome === 'read-failed') &&
      parsed.status === LINEAR_GRANT_REJECTED_STATUS
    ) {
      await markNeedsReconnect(tx, permit.connectionId, new Date());
      return 'reconnect';
    }
    if (record === null) return 'finished';
    const accounting = await record(tx);
    await tx
      .update(destinationRequests)
      .set({ result: { receipt: parsed, accounting } })
      .where(eq(destinationRequests.id, permit.requestId));
    return accounting === 'fenced' ? 'fenced' : 'finished';
  });
}
