import { schema, type Db } from '@openlisten/core';
import { and, eq, inArray } from 'drizzle-orm';

const { mentions } = schema;

export async function settleAlertsBatch(
  db: Db,
  batchId: string,
  mentionIds: string[],
  at: Date,
): Promise<void> {
  await db
    .update(mentions)
    .set({ alertsSettledAt: at })
    .where(
      and(
        inArray(mentions.id, mentionIds),
        eq(mentions.alertsBatchId, batchId),
      ),
    );
}
