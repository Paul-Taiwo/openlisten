import { schema, type Db } from '@openlisten/core';
import { and, eq, inArray, sql } from 'drizzle-orm';

const { batchExecutions, mentions } = schema;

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
        sql`not exists (select 1 from ${batchExecutions} where ${batchExecutions.family} = 'alerts' and ${batchExecutions.batchId} = ${batchId} and ${batchExecutions.state} in ('running', 'uncertain'))`,
      ),
    );
}
