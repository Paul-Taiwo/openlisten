import { and, eq, sql } from 'drizzle-orm';

import { destinationConnections } from '../db/schema.ts';
import type { DbTransaction } from '../types.ts';

export async function markNeedsReconnect(
  tx: DbTransaction,
  connectionId: string,
  now: Date,
): Promise<void> {
  await tx
    .update(destinationConnections)
    .set({
      state: 'needs-reconnect',
      revision: sql`${destinationConnections.revision} + 1`,
      updatedAt: now,
    })
    .where(
      and(
        eq(destinationConnections.id, connectionId),
        eq(destinationConnections.state, 'active'),
      ),
    );
}
