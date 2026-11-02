import { randomUUID } from 'node:crypto';

import {
  OUTSTANDING_PER_WORKSPACE,
  PROJECT_JOB_PRIORITY,
  PROJECT_JOB_RETENTION,
  TICK_CURSOR_TTL_SECONDS,
  TICK_PROJECTS_PER_WORKSPACE,
  TICK_SCAN_PROJECTS,
  TICK_WORKSPACES,
} from '../constants.ts';
import { rotateWorkspaces } from '../dispatch/rotateWorkspaces.ts';
import type { ProjectControl, ProjectJobFamily } from '../types.ts';
import { outstandingKey } from './outstandingKey.ts';
import { projectsAfter } from './projectsAfter.ts';
import { reconcileOutstanding } from './reconcileOutstanding.ts';
import { reserveOccurrence } from './reserveOccurrence.ts';
import { reserveRun } from './reserveRun.ts';
import { cancelRun } from './cancelRun.ts';

export async function scheduleProjectJobs(
  control: ProjectControl,
  family: ProjectJobFamily,
): Promise<number> {
  const { db, redis, prefix, runtimes, now } = control;
  const byWorkspace = new Map(
    runtimes.map((runtime) => [runtime.workspaceId, runtime]),
  );
  const served = await rotateWorkspaces(
    redis,
    `${prefix}:tick-cursor:${family.name}`,
    [...byWorkspace.keys()],
    TICK_WORKSPACES,
  );
  let enqueued = 0;
  for (const workspaceId of served) {
    const runtime = byWorkspace.get(workspaceId);
    if (runtime === undefined) continue;
    const key = outstandingKey(prefix, family.name, workspaceId);
    await reconcileOutstanding(
      db,
      redis,
      key,
      family.queue,
      family.name,
      workspaceId,
      now,
    );
    const cursorKey = `${prefix}:tick-cursor:${family.name}:${workspaceId}`;
    const candidates = await projectsAfter(
      db,
      workspaceId,
      await redis.get(cursorKey),
      TICK_SCAN_PROJECTS,
    );
    let considered: string | null = null;
    let projectsQueued = 0;
    let full = false;
    for (const project of candidates) {
      let queuedHere = false;
      for (const request of await family.plan(project, runtime, now)) {
        if ((await redis.hexists(key, request.identity)) === 1) continue;
        const occurrenceId = `${request.identity}:${randomUUID()}`;
        const scope = {
          family: family.name,
          workspaceId,
          projectId: project.id,
          kind: request.kind,
        };
        if (!(await reserveRun(db, scope, occurrenceId, now))) continue;
        const reserved = await reserveOccurrence(
          redis,
          key,
          request.identity,
          occurrenceId,
          OUTSTANDING_PER_WORKSPACE,
        );
        if (reserved !== 'reserved')
          await cancelRun(db, scope, occurrenceId, now);
        if (reserved === 'full') {
          full = true;
          break;
        }
        if (reserved === 'held') continue;
        await family.queue.add(
          request.name,
          { ...request.data, projectId: project.id },
          {
            jobId: occurrenceId,
            priority: PROJECT_JOB_PRIORITY,
            removeOnComplete: PROJECT_JOB_RETENTION,
            attempts: runtime.config.POLL_JOB_ATTEMPTS,
            backoff: {
              type: 'exponential',
              delay: runtime.config.POLL_BACKOFF_MS,
            },
          },
        );
        enqueued += 1;
        queuedHere = true;
      }
      if (full) break;
      considered = project.id;
      if (queuedHere) projectsQueued += 1;
      if (projectsQueued >= TICK_PROJECTS_PER_WORKSPACE) break;
    }
    if (considered !== null)
      await redis.set(cursorKey, considered, 'EX', TICK_CURSOR_TTL_SECONDS);
  }
  return enqueued;
}
