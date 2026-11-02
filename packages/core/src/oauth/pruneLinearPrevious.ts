import { and, asc, eq, inArray, lte } from 'drizzle-orm';

import { LINEAR_PREVIOUS_PRUNE_BATCH } from '../constants.ts';
import { destinationConnections } from '../db/schema.ts';
import type { Db } from '../types.ts';

export async function pruneLinearPrevious(db: Db, now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select({ id: destinationConnections.id })
      .from(destinationConnections)
      .where(
        and(
          eq(destinationConnections.provider, 'linear'),
          eq(destinationConnections.refreshState, 'idle'),
          lte(destinationConnections.previousCredentialsExpiresAt, now),
        ),
      )
      .orderBy(asc(destinationConnections.previousCredentialsExpiresAt))
      .limit(LINEAR_PREVIOUS_PRUNE_BATCH)
      .for('update', { skipLocked: true });
    if (due.length === 0) return 0;
    await tx
      .update(destinationConnections)
      .set({ previousCredentials: null, previousCredentialsExpiresAt: null })
      .where(
        inArray(
          destinationConnections.id,
          due.map(({ id }) => id),
        ),
      );
    return due.length;
  });
}
