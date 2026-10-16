import { schema, type Db } from '@openlisten/core';
import { and, eq, inArray, isNull } from 'drizzle-orm';

const { mentions } = schema;

export async function releaseClassifyBatch(
  db: Db,
  batchId: string,
  mentionIds: string[],
): Promise<void> {
  await db
    .update(mentions)
    .set({ classifyBatchId: null, classifyQueuedAt: null })
    .where(
      and(
        inArray(mentions.id, mentionIds),
        eq(mentions.classifyBatchId, batchId),
        isNull(mentions.classifiedAt),
      ),
    );
}
