import { schema, type Db } from '@openlisten/core';
import { and, eq, inArray } from 'drizzle-orm';

const { mentions } = schema;

export async function releaseAlertsBatch(
  db: Db,
  batchId: string,
  mentionIds: string[],
): Promise<void> {
  await db
    .update(mentions)
    .set({ alertsBatchId: null, alertsQueuedAt: null })
    .where(
      and(
        inArray(mentions.id, mentionIds),
        eq(mentions.alertsBatchId, batchId),
      ),
    );
}
