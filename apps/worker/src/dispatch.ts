import { createHash } from 'node:crypto';

import { schema, type Config, type Db } from '@openlisten/core';
import type { Queue } from 'bullmq';
import { and, asc, inArray, isNull } from 'drizzle-orm';

const { mentions } = schema;
const DISPATCH_BATCHES = 50;

export interface ClassifyJob {
  projectId: string;
  mentionIds: string[];
}

function jobId(mentionIds: string[]): string {
  return `classify-${createHash('sha256').update(mentionIds.join(',')).digest('hex')}`;
}

export async function dispatchClassify(
  db: Db,
  queue: Queue,
  config: Config,
  now: () => Date = () => new Date(),
): Promise<number> {
  return db.transaction(async (tx) => {
    const pending = await tx
      .select({ id: mentions.id, projectId: mentions.projectId })
      .from(mentions)
      .where(
        and(
          isNull(mentions.classifyQueuedAt),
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
    if (pending.length === 0) return 0;

    const byProject = new Map<string, string[]>();
    for (const row of pending) {
      byProject.set(row.projectId, [
        ...(byProject.get(row.projectId) ?? []),
        row.id,
      ]);
    }
    const jobs: { name: string; data: ClassifyJob; opts: object }[] = [];
    for (const [projectId, ids] of byProject) {
      for (
        let index = 0;
        index < ids.length;
        index += config.CLASSIFY_BATCH_SIZE
      ) {
        const mentionIds = ids.slice(index, index + config.CLASSIFY_BATCH_SIZE);
        jobs.push({
          name: 'classify',
          data: { projectId, mentionIds },
          opts: {
            jobId: jobId(mentionIds),
            attempts: config.POLL_JOB_ATTEMPTS,
            backoff: { type: 'exponential', delay: config.POLL_BACKOFF_MS },
          },
        });
      }
    }
    await queue.addBulk(jobs);
    await tx
      .update(mentions)
      .set({ classifyQueuedAt: now() })
      .where(
        inArray(
          mentions.id,
          pending.map((row) => row.id),
        ),
      );
    return pending.length;
  });
}
