import {
  schema,
  type Db,
  type HeldReason,
  type ProjectJobKind,
} from '@openlisten/core';
import type { Queue } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';

import {
  ENQUEUE_GRACE_MS,
  MAX_PROJECT_FAILURES,
  OCCURRENCE_SEPARATOR,
  PROJECT_RETRY_AFTER_MS,
  RELEASE_OCCURRENCE_SCRIPT,
  RUNNING_JOB_STATES,
} from '../constants.ts';
import { lockProjectJobs } from '../locks/lockProjectJobs.ts';
import type {
  HeldOccurrence,
  ProjectJobFamilyName,
  Transaction,
} from '../types.ts';

const { projectJobHeads, projectJobRuns } = schema;

async function block(
  tx: Transaction,
  projectId: string,
  kind: ProjectJobKind,
  reason: HeldReason,
  now: Date,
) {
  await tx
    .update(projectJobHeads)
    .set({ blockedAt: now, blockedReason: reason })
    .where(
      and(
        eq(projectJobHeads.projectId, projectId),
        eq(projectJobHeads.kind, kind),
      ),
    );
}

export async function reconcileOutstanding(
  db: Db,
  redis: Redis,
  key: string,
  queue: Queue,
  family: ProjectJobFamilyName,
  workspaceId: string,
  now: Date,
): Promise<number> {
  const held: HeldOccurrence[] = [];
  for (const [identity, value] of Object.entries(await redis.hgetall(key))) {
    const [occurrenceId, reservedAt] = value.split(OCCURRENCE_SEPARATOR);
    if (occurrenceId === undefined || reservedAt === undefined) continue;
    const [run] = await db
      .select({ updatedAt: projectJobRuns.updatedAt })
      .from(projectJobRuns)
      .where(eq(projectJobRuns.occurrenceId, occurrenceId));
    const state = await queue.getJobState(occurrenceId);
    held.push({
      identity,
      value,
      occurrenceId,
      reservedAt: Number(reservedAt),
      live: RUNNING_JOB_STATES.includes(state),
      updatedAt: run?.updatedAt ?? null,
    });
  }
  const freed: HeldOccurrence[] = [];
  await db.transaction(async (tx) => {
    await lockProjectJobs(tx, family, workspaceId);
    for (const entry of held) {
      const [run] = await tx
        .select()
        .from(projectJobRuns)
        .where(eq(projectJobRuns.occurrenceId, entry.occurrenceId))
        .for('update');
      if (
        (run?.updatedAt.getTime() ?? null) !==
        (entry.updatedAt?.getTime() ?? null)
      )
        continue;
      const pastGrace = now.getTime() - entry.reservedAt >= ENQUEUE_GRACE_MS;
      const dispose = async (
        changes: Partial<typeof projectJobRuns.$inferInsert>,
      ) => {
        await tx
          .update(projectJobRuns)
          .set({ ...changes, updatedAt: now })
          .where(eq(projectJobRuns.occurrenceId, entry.occurrenceId));
        freed.push(entry);
      };
      if (run === undefined) {
        if (!entry.live && pastGrace) freed.push(entry);
        continue;
      }
      if (run.state === 'reserved') {
        if (!entry.live && pastGrace) await dispose({ state: 'cancelled' });
        continue;
      }
      if (run.state === 'running' || run.state === 'retrying') {
        if (entry.live) continue;
        await dispose({ state: 'uncertain' });
        await block(tx, run.projectId, run.kind, 'uncertain', now);
        continue;
      }
      if (
        run.state === 'succeeded' ||
        run.state === 'noop' ||
        run.state === 'stopped' ||
        run.state === 'stale'
      ) {
        await dispose({ disposition: 'released' });
        continue;
      }
      if (run.state === 'uncertain' || run.state === 'cancelled') {
        freed.push(entry);
        continue;
      }
      if (run.state === 'failed_provider') {
        const [head] = await tx
          .select({ failures: projectJobHeads.failures })
          .from(projectJobHeads)
          .where(
            and(
              eq(projectJobHeads.projectId, run.projectId),
              eq(projectJobHeads.kind, run.kind),
            ),
          );
        if ((head?.failures ?? 0) >= MAX_PROJECT_FAILURES) {
          await dispose({ disposition: 'quarantined' });
          await block(tx, run.projectId, run.kind, 'quarantined', now);
          continue;
        }
      }
      const cooled =
        run.failedAt !== null &&
        now.getTime() - run.failedAt.getTime() >= PROJECT_RETRY_AFTER_MS;
      if (cooled) await dispose({ disposition: 'released' });
    }
  });
  let released = 0;
  for (const entry of freed)
    released += Number(
      await redis.eval(
        RELEASE_OCCURRENCE_SCRIPT,
        1,
        key,
        entry.identity,
        entry.value,
      ),
    );
  return released;
}
