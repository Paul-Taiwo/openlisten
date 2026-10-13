import type { Config } from '@openlisten/core';
import type { Queue } from 'bullmq';

import type { MentionBatchJob, UnsentRow } from '../types.ts';

export async function queueBatches(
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
