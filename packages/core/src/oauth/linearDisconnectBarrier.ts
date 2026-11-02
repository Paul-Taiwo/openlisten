import { and, eq, inArray, sql } from 'drizzle-orm';

import { destinationConnections, destinationRequests } from '../db/schema.ts';
import type { DbTransaction } from '../types.ts';

export async function linearDisconnectBarrier(
  tx: DbTransaction,
  connection: typeof destinationConnections.$inferSelect,
  now: Date,
): Promise<'drained' | 'busy' | 'needs-resolution'> {
  if (connection.admissionClosedAt === null)
    await tx
      .update(destinationConnections)
      .set({
        admissionClosedAt: now,
        admissionClosedRevision: connection.revision + 1,
        revision: connection.revision + 1,
        updatedAt: now,
      })
      .where(eq(destinationConnections.id, connection.id));
  if (connection.refreshState !== 'idle') return 'needs-resolution';
  const unresolved = await tx
    .select({
      state: destinationRequests.state,
      due: sql<boolean>`${destinationRequests.deadlineAt} <= clock_timestamp()`,
    })
    .from(destinationRequests)
    .where(
      and(
        eq(destinationRequests.connectionId, connection.id),
        inArray(destinationRequests.state, ['running', 'uncertain']),
      ),
    );
  if (unresolved.length === 0) return 'drained';
  return unresolved.some((row) => row.state === 'uncertain' || row.due)
    ? 'needs-resolution'
    : 'busy';
}
