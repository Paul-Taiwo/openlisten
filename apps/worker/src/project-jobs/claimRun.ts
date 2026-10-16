import { schema, type Db } from '@openlisten/core';
import type { Redis } from 'ioredis';
import { and, eq } from 'drizzle-orm';

import { lockProjectJobs } from '../locks/lockProjectJobs.ts';
import type { RunScope } from '../types.ts';
import { outstandingKey } from './outstandingKey.ts';
import { ownsOccurrence } from './ownsOccurrence.ts';

const { projectJobHeads, projectJobRuns } = schema;

export async function claimRun(
  db: Db,
  redis: Redis,
  prefix: string,
  scope: RunScope,
  identity: string,
  occurrenceId: string,
  token: string,
  now: Date,
): Promise<'claimed' | 'blocked' | 'stale'> {
  return db.transaction(async (tx) => {
    await lockProjectJobs(tx, scope.family, scope.workspaceId);
    const [run] = await tx
      .select({
        state: projectJobRuns.state,
        projectId: projectJobRuns.projectId,
        kind: projectJobRuns.kind,
      })
      .from(projectJobRuns)
      .where(eq(projectJobRuns.occurrenceId, occurrenceId))
      .for('update');
    if (run?.projectId !== scope.projectId || run.kind !== scope.kind)
      return 'stale';
    if (run.state === 'running') return 'blocked';
    if (run.state !== 'reserved' && run.state !== 'retrying') return 'stale';
    const [head] = await tx
      .select({ blockedAt: projectJobHeads.blockedAt })
      .from(projectJobHeads)
      .where(
        and(
          eq(projectJobHeads.projectId, scope.projectId),
          eq(projectJobHeads.kind, scope.kind),
        ),
      );
    if (head?.blockedAt !== null) return 'stale';
    const key = outstandingKey(prefix, scope.family, scope.workspaceId);
    if (!(await ownsOccurrence(redis, key, identity, occurrenceId)))
      return 'stale';
    await tx
      .update(projectJobRuns)
      .set({ state: 'running', token, updatedAt: now })
      .where(eq(projectJobRuns.occurrenceId, occurrenceId));
    return 'claimed';
  });
}
