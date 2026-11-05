import { randomUUID } from 'node:crypto';

import { schema, type Config, type Db } from '@openlisten/core';
import type { Queue } from 'bullmq';
import {
  and,
  asc,
  countDistinct,
  eq,
  inArray,
  isNotNull,
  isNull,
  not,
} from 'drizzle-orm';

import { DISPATCH_BATCHES } from '../constants.ts';
import { lockDispatch } from '../locks/lockDispatch.ts';
import type { DispatchFamily, UnsentRow } from '../types.ts';
import { chunkByProject } from './chunkByProject.ts';
import { queueBatches } from './queueBatches.ts';

const { mentions, projects } = schema;

export async function dispatchBatches(
  db: Db,
  queue: Queue,
  config: Config,
  now: () => Date,
  family: DispatchFamily,
  workspaces: string[],
): Promise<number> {
  const size = family.batchSize(config);
  const cap =
    Math.min(config.WORKER_WORKSPACE_CONCURRENCY, family.queueLimit(config)) *
    DISPATCH_BATCHES;
  const unsent: UnsentRow[] = [];
  for (const workspaceId of workspaces) {
    const owned = inArray(
      mentions.projectId,
      db
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.workspaceId, workspaceId),
            eq(projects.draft, false),
            isNull(projects.deletedAt),
            eq(projects.sample, false),
          ),
        ),
    );
    const assigned = await db.transaction(async (tx) => {
      await lockDispatch(tx, family.name, workspaceId);
      const [open] = await tx
        .select({ batches: countDistinct(family.batchId) })
        .from(mentions)
        .where(
          and(
            isNotNull(family.batchId),
            not(family.terminal),
            isNull(family.heldAt),
            owned,
          ),
        );
      const room = cap - (open?.batches ?? 0);
      if (room > 0) {
        const pending = await tx
          .select({ id: mentions.id, projectId: mentions.projectId })
          .from(mentions)
          .where(
            and(
              isNull(family.batchId),
              family.pending,
              isNull(family.heldAt),
              owned,
            ),
          )
          .orderBy(
            asc(mentions.projectId),
            asc(mentions.createdAt),
            asc(mentions.id),
          )
          .limit(room * size)
          .for('update', { skipLocked: true });
        for (const ids of chunkByProject(pending, size).slice(0, room)) {
          await tx
            .update(mentions)
            .set(family.assign(randomUUID()))
            .where(inArray(mentions.id, ids));
        }
      }
      const waiting = tx
        .selectDistinct({ batchId: family.batchId })
        .from(mentions)
        .where(
          and(
            isNotNull(family.batchId),
            isNull(family.queuedAt),
            not(family.terminal),
            isNull(family.heldAt),
            owned,
          ),
        )
        .limit(cap);
      return tx
        .select({
          id: mentions.id,
          projectId: mentions.projectId,
          batchId: family.batchId,
        })
        .from(mentions)
        .where(and(inArray(family.batchId, waiting), owned))
        .orderBy(asc(mentions.createdAt), asc(mentions.id));
    });
    unsent.push(...assigned);
  }
  if (unsent.length === 0) return 0;
  await queueBatches(queue, family.name, unsent, config);
  const at = now();
  for (const batchId of new Set(unsent.map((row) => row.batchId))) {
    if (batchId === null) continue;
    await db
      .update(mentions)
      .set(family.queued(at))
      .where(
        and(
          eq(family.batchId, batchId),
          isNull(family.queuedAt),
          inArray(
            mentions.id,
            unsent.map((row) => row.id),
          ),
        ),
      );
  }
  return unsent.length;
}
