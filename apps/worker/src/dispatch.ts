import { randomUUID } from 'node:crypto';

import { schema, type Config, type Db } from '@openlisten/core';
import type { Queue } from 'bullmq';
import { and, asc, inArray, isNotNull, isNull } from 'drizzle-orm';

const { mentions } = schema;
const DISPATCH_BATCHES = 50;

export interface MentionBatchJob {
  projectId: string;
  mentionIds: string[];
}

export type ClassifyJob = MentionBatchJob;
export type AlertsJob = MentionBatchJob;

interface PendingRow {
  id: string;
  projectId: string;
}

function chunkByProject(rows: PendingRow[], size: number): string[][] {
  const byProject = new Map<string, string[]>();
  for (const row of rows) {
    byProject.set(row.projectId, [
      ...(byProject.get(row.projectId) ?? []),
      row.id,
    ]);
  }
  const chunks: string[][] = [];
  for (const ids of byProject.values()) {
    for (let index = 0; index < ids.length; index += size) {
      chunks.push(ids.slice(index, index + size));
    }
  }
  return chunks;
}

interface UnsentRow extends PendingRow {
  batchId: string | null;
}

async function queueBatches(
  queue: Queue,
  name: string,
  rows: UnsentRow[],
  config: Config,
): Promise<void> {
  const batches = new Map<string, MentionBatchJob>();
  for (const row of rows) {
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
      name,
      data,
      opts: {
        jobId: batchId,
        attempts: config.POLL_JOB_ATTEMPTS,
        backoff: { type: 'exponential', delay: config.POLL_BACKOFF_MS },
      },
    })),
  );
}

export async function dispatchClassify(
  db: Db,
  queue: Queue,
  config: Config,
  now: () => Date = () => new Date(),
): Promise<number> {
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
    for (const ids of chunkByProject(pending, config.CLASSIFY_BATCH_SIZE)) {
      await tx
        .update(mentions)
        .set({ classifyBatchId: randomUUID() })
        .where(inArray(mentions.id, ids));
    }
  });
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
  await queueBatches(queue, 'classify', unsent, config);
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

export async function dispatchAlerts(
  db: Db,
  queue: Queue,
  config: Config,
  now: () => Date = () => new Date(),
): Promise<number> {
  await db.transaction(async (tx) => {
    const pending = await tx
      .select({ id: mentions.id, projectId: mentions.projectId })
      .from(mentions)
      .where(and(isNull(mentions.alertsBatchId), isNotNull(mentions.label)))
      .orderBy(
        asc(mentions.projectId),
        asc(mentions.createdAt),
        asc(mentions.id),
      )
      .limit(config.ALERTS_BATCH_SIZE * DISPATCH_BATCHES)
      .for('update', { skipLocked: true });
    for (const ids of chunkByProject(pending, config.ALERTS_BATCH_SIZE)) {
      await tx
        .update(mentions)
        .set({ alertsBatchId: randomUUID() })
        .where(inArray(mentions.id, ids));
    }
  });
  const unsent = await db
    .select({
      id: mentions.id,
      projectId: mentions.projectId,
      batchId: mentions.alertsBatchId,
    })
    .from(mentions)
    .where(
      and(isNotNull(mentions.alertsBatchId), isNull(mentions.alertsQueuedAt)),
    )
    .orderBy(asc(mentions.createdAt), asc(mentions.id));
  if (unsent.length === 0) return 0;
  await queueBatches(queue, 'alerts', unsent, config);
  await db
    .update(mentions)
    .set({ alertsQueuedAt: now() })
    .where(
      inArray(
        mentions.id,
        unsent.map((row) => row.id),
      ),
    );
  return unsent.length;
}
