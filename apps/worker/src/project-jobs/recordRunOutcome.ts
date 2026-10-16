import { schema, type Db } from '@openlisten/core';
import { and, eq, lt, sql } from 'drizzle-orm';

import { lockProjectJobs } from '../locks/lockProjectJobs.ts';
import type { RunOutcome, RunScope } from '../types.ts';

const { projectJobHeads, projectJobRuns } = schema;

export async function recordRunOutcome(
  db: Db,
  scope: RunScope,
  occurrenceId: string,
  token: string,
  outcome: RunOutcome,
  now: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockProjectJobs(tx, scope.family, scope.workspaceId);
    const failed = outcome === 'failed_provider' || outcome === 'failed_other';
    const [run] = await tx
      .update(projectJobRuns)
      .set({
        state: outcome,
        token: outcome === 'retrying' ? null : token,
        failedAt: failed ? now : null,
        updatedAt: now,
      })
      .where(
        and(
          eq(projectJobRuns.occurrenceId, occurrenceId),
          eq(projectJobRuns.token, token),
          eq(projectJobRuns.state, 'running'),
        ),
      )
      .returning({ generation: projectJobRuns.generation });
    if (run === undefined) return false;
    const head = and(
      eq(projectJobHeads.projectId, scope.projectId),
      eq(projectJobHeads.kind, scope.kind),
    );
    if (outcome === 'failed_provider')
      await tx
        .update(projectJobHeads)
        .set({
          failures: sql`${projectJobHeads.failures} + 1`,
          lastFailedGeneration: run.generation,
        })
        .where(
          and(head, lt(projectJobHeads.lastFailedGeneration, run.generation)),
        );
    if (outcome === 'uncertain')
      await tx
        .update(projectJobHeads)
        .set({ blockedAt: now, blockedReason: 'uncertain' })
        .where(head);
    if (outcome === 'succeeded')
      await tx
        .update(projectJobHeads)
        .set({ failures: 0 })
        .where(
          and(head, lt(projectJobHeads.lastFailedGeneration, run.generation)),
        );
    return true;
  });
}
