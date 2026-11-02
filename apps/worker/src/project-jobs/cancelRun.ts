import { schema, type Db } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { lockProjectJobs } from '../locks/lockProjectJobs.ts';
import type { RunScope } from '../types.ts';

const { projectJobRuns } = schema;

export async function cancelRun(
  db: Db,
  scope: RunScope,
  occurrenceId: string,
  now: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockProjectJobs(tx, scope.family, scope.workspaceId);
    await tx
      .update(projectJobRuns)
      .set({ state: 'cancelled', updatedAt: now })
      .where(
        and(
          eq(projectJobRuns.occurrenceId, occurrenceId),
          eq(projectJobRuns.state, 'reserved'),
        ),
      );
  });
}
