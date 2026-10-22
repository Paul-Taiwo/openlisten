import { and, asc, eq, inArray, lte, notExists, sql } from 'drizzle-orm';

import {
  LINEAR_RECEIPT_PRUNE_BATCH,
  LINEAR_RECEIPT_RETENTION_MS,
  MILLISECONDS_PER_SECOND,
} from '../constants.ts';
import { destinationAbandonments, destinationRequests } from '../db/schema.ts';
import type { Db } from '../types.ts';

export async function pruneFinishedRequests(db: Db): Promise<number> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select({ id: destinationRequests.id })
      .from(destinationRequests)
      .where(
        and(
          eq(destinationRequests.state, 'finished'),
          lte(
            destinationRequests.finishedAt,
            sql`clock_timestamp() - make_interval(secs => ${LINEAR_RECEIPT_RETENTION_MS / MILLISECONDS_PER_SECOND})`,
          ),
          notExists(
            tx
              .select({ id: destinationAbandonments.id })
              .from(destinationAbandonments)
              .where(
                eq(destinationAbandonments.requestId, destinationRequests.id),
              ),
          ),
        ),
      )
      .orderBy(asc(destinationRequests.finishedAt), asc(destinationRequests.id))
      .limit(LINEAR_RECEIPT_PRUNE_BATCH)
      .for('update', { skipLocked: true });
    if (due.length === 0) return 0;
    await tx.delete(destinationRequests).where(
      and(
        inArray(
          destinationRequests.id,
          due.map(({ id }) => id),
        ),
        eq(destinationRequests.state, 'finished'),
      ),
    );
    return due.length;
  });
}
