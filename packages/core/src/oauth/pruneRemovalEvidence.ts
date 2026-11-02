import { and, asc, inArray, isNull, lte, sql } from 'drizzle-orm';

import {
  DESTINATION_REMOVAL_EVIDENCE_DISPOSED,
  DESTINATION_TARGET,
  REMOVAL_EVIDENCE_PRUNE_BATCH,
} from '../constants.ts';
import { destinationRemovalEvidence, securityEvents } from '../db/schema.ts';
import type { Db } from '../types.ts';

export async function pruneRemovalEvidence(db: Db): Promise<number> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select({
        id: destinationRemovalEvidence.id,
        routeId: destinationRemovalEvidence.routeId,
        workspaceId: destinationRemovalEvidence.workspaceId,
      })
      .from(destinationRemovalEvidence)
      .where(
        and(
          isNull(destinationRemovalEvidence.disposedAt),
          lte(destinationRemovalEvidence.disposeAfter, sql`clock_timestamp()`),
        ),
      )
      .orderBy(asc(destinationRemovalEvidence.disposeAfter))
      .limit(REMOVAL_EVIDENCE_PRUNE_BATCH)
      .for('update', { skipLocked: true });
    if (due.length === 0) return 0;
    await tx
      .update(destinationRemovalEvidence)
      .set({
        routeOutput: null,
        credentials: null,
        previousCredentials: null,
        disposedAt: sql`clock_timestamp()`,
      })
      .where(
        inArray(
          destinationRemovalEvidence.id,
          due.map(({ id }) => id),
        ),
      );
    await tx.insert(securityEvents).values(
      due.map(({ routeId, workspaceId }) => ({
        at: sql`clock_timestamp()`,
        actorUserId: null,
        workspaceId,
        operation: DESTINATION_REMOVAL_EVIDENCE_DISPOSED,
        result: 'ok',
        targetType: DESTINATION_TARGET,
        targetId: routeId,
      })),
    );
    return due.length;
  });
}
