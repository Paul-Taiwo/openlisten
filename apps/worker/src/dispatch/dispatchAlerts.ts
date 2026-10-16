import { randomUUID } from 'node:crypto';

import { schema, type Config, type Db } from '@openlisten/core';
import type { Queue } from 'bullmq';
import { and, asc, inArray, isNotNull, isNull } from 'drizzle-orm';

import { chunkByProject } from './chunkByProject.ts';
import { DISPATCH_BATCHES } from '../constants.ts';
import { queueBatches } from './queueBatches.ts';

const { mentions, projects } = schema;

export async function dispatchAlerts(
  db: Db,
  queue: Queue,
  config: Config,
  now: () => Date,
  workspaces: string[],
): Promise<number> {
  if (workspaces.length === 0) return 0;
  const admitted = inArray(
    mentions.projectId,
    db
      .select({ id: projects.id })
      .from(projects)
      .where(inArray(projects.workspaceId, workspaces)),
  );
  await db.transaction(async (tx) => {
    const pending = await tx
      .select({ id: mentions.id, projectId: mentions.projectId })
      .from(mentions)
      .where(
        and(
          isNull(mentions.alertsBatchId),
          isNotNull(mentions.label),
          admitted,
        ),
      )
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
      and(
        isNotNull(mentions.alertsBatchId),
        isNull(mentions.alertsQueuedAt),
        admitted,
      ),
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
