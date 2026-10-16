import { schema, type Db } from '@openlisten/core';
import { and, eq, sql } from 'drizzle-orm';

import { lockProjectJobs } from '../locks/lockProjectJobs.ts';
import type { RunScope } from '../types.ts';

const { projectJobHeads, projectJobRuns } = schema;

export async function reserveRun(
  db: Db,
  scope: RunScope,
  occurrenceId: string,
  now: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockProjectJobs(tx, scope.family, scope.workspaceId);
    await tx
      .insert(projectJobHeads)
      .values({ projectId: scope.projectId, kind: scope.kind })
      .onConflictDoNothing();
    const [head] = await tx
      .update(projectJobHeads)
      .set({ nextGeneration: sql`${projectJobHeads.nextGeneration} + 1` })
      .where(
        and(
          eq(projectJobHeads.projectId, scope.projectId),
          eq(projectJobHeads.kind, scope.kind),
          sql`${projectJobHeads.blockedAt} is null`,
        ),
      )
      .returning({ generation: projectJobHeads.nextGeneration });
    if (head === undefined) return false;
    await tx.insert(projectJobRuns).values({
      occurrenceId,
      projectId: scope.projectId,
      kind: scope.kind,
      generation: head.generation - 1,
      state: 'reserved',
      updatedAt: now,
    });
    return true;
  });
}
