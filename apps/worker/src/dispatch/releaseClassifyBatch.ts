import { schema, type Db } from '@openlisten/core';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

const { batchExecutions, mentions } = schema;

export async function releaseClassifyBatch(
  db: Db,
  projectId: string,
  batchId: string,
  mentionIds: string[],
): Promise<void> {
  await db
    .update(mentions)
    .set({ classifyBatchId: null, classifyQueuedAt: null })
    .where(
      and(
        inArray(mentions.id, mentionIds),
        eq(mentions.projectId, projectId),
        eq(mentions.classifyBatchId, batchId),
        sql`not exists (select 1 from ${batchExecutions} where ${batchExecutions.family} = 'classify' and ${batchExecutions.batchId} = ${batchId} and ${batchExecutions.state} in ('running', 'uncertain'))`,
        isNull(mentions.classifiedAt),
      ),
    );
}
