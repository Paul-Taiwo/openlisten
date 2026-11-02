import { and, asc, inArray, isNull, lte, sql } from 'drizzle-orm';

import {
  ABANDONED_EVIDENCE_PRUNE_BATCH,
  DESTINATION_EVIDENCE_DISPOSED,
  DESTINATION_TARGET,
} from '../constants.ts';
import {
  destinationAbandonments,
  projects,
  securityEvents,
} from '../db/schema.ts';
import type { Db } from '../types.ts';

export async function pruneAbandonedEvidence(db: Db): Promise<number> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select({
        id: destinationAbandonments.id,
        routeId: destinationAbandonments.routeId,
        projectId: destinationAbandonments.projectId,
      })
      .from(destinationAbandonments)
      .where(
        and(
          isNull(destinationAbandonments.credentialsDisposedAt),
          lte(
            destinationAbandonments.credentialsDisposeAfter,
            sql`clock_timestamp()`,
          ),
        ),
      )
      .orderBy(asc(destinationAbandonments.credentialsDisposeAfter))
      .limit(ABANDONED_EVIDENCE_PRUNE_BATCH)
      .for('update', { skipLocked: true });
    if (due.length === 0) return 0;
    await tx
      .update(destinationAbandonments)
      .set({
        initialCurrent: null,
        initialPrevious: null,
        lateCurrent: null,
        latePrevious: null,
        credentialsDisposedAt: sql`clock_timestamp()`,
      })
      .where(
        inArray(
          destinationAbandonments.id,
          due.map(({ id }) => id),
        ),
      );
    const owners = await tx
      .select({ id: projects.id, workspaceId: projects.workspaceId })
      .from(projects)
      .where(
        inArray(
          projects.id,
          due.map(({ projectId }) => projectId),
        ),
      );
    const workspaceOf = new Map(
      owners.map(({ id, workspaceId }) => [id, workspaceId]),
    );
    await tx.insert(securityEvents).values(
      due.map(({ routeId, projectId }) => ({
        at: sql`clock_timestamp()`,
        actorUserId: null,
        workspaceId: workspaceOf.get(projectId) ?? null,
        operation: DESTINATION_EVIDENCE_DISPOSED,
        result: 'ok',
        targetType: DESTINATION_TARGET,
        targetId: routeId,
      })),
    );
    return due.length;
  });
}
