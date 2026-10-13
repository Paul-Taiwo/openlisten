import { randomUUID } from 'node:crypto';

import { schema, type Config, type Db } from '@openlisten/core';
import type { Queue } from 'bullmq';
import { and, asc, inArray, isNotNull, isNull } from 'drizzle-orm';

const { mentions } = schema;
const DISPATCH_BATCHES = 50;

export interface ClassifyJob {
  projectId: string;
  mentionIds: string[];
}

async function assignBatches(db: Db, config: Config): Promise<void> {
  await db.transaction(async (tx) => {
    const pending = await tx
      .select({ id: mentions.id, projectId: mentions.projectId })
      .from(mentions)
      .where(
        and(
          isNull(mentions.classifyBatchId),
          isNull(mentions.classifiedAt),
          isNull(mentions.duplicateOf),
        ),
      )
      .orderBy(
        asc(mentions.projectId),
        asc(mentions.createdAt),
        asc(mentions.id),
      )
      .limit(config.CLASSIFY_BATCH_SIZE * DISPATCH_BATCHES)
      .for('update', { skipLocked: true });

    const byProject = new Map<string, string[]>();
    for (const row of pending) {
      byProject.set(row.projectId, [
        ...(byProject.get(row.projectId) ?? []),
        row.id,
      ]);
    }
    for (const ids of byProject.values()) {
      for (
        let index = 0;
        index < ids.length;
        index += config.CLASSIFY_BATCH_SIZE
      ) {
        await tx
          .update(mentions)
          .set({ classifyBatchId: randomUUID() })
          .where(
            inArray(
              mentions.id,
              ids.slice(index, index + config.CLASSIFY_BATCH_SIZE),
            ),
          );
      }
    }
  });
}

export async function dispatchClassify(
  db: Db,
  queue: Queue,
  config: Config,
  now: () => Date = () => new Date(),
): Promise<number> {
  await assignBatches(db, config);
  const unsent = await db
    .select({
      id: mentions.id,
      projectId: mentions.projectId,
      batchId: mentions.classifyBatchId,
    })
    .from(mentions)
    .where(
      and(
        isNotNull(mentions.classifyBatchId),
        isNull(mentions.classifyQueuedAt),
      ),
    )
    .orderBy(asc(mentions.createdAt), asc(mentions.id));
  if (unsent.length === 0) return 0;

  const batches = new Map<string, ClassifyJob>();
  for (const row of unsent) {
    if (row.batchId === null) continue;
    const batch = batches.get(row.batchId) ?? {
      projectId: row.projectId,
      mentionIds: [],
    };
    batch.mentionIds.push(row.id);
    batches.set(row.batchId, batch);
  }
  await queue.addBulk(
    [...batches].map(([batchId, data]) => ({
      name: 'classify',
      data,
      opts: {
        jobId: batchId,
        attempts: config.POLL_JOB_ATTEMPTS,
        backoff: { type: 'exponential', delay: config.POLL_BACKOFF_MS },
      },
    })),
  );
  await db
    .update(mentions)
    .set({ classifyQueuedAt: now() })
    .where(
      inArray(
        mentions.id,
        unsent.map((row) => row.id),
      ),
    );
  return unsent.length;
}
