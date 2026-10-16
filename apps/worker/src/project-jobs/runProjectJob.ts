import { schema, stoppedWork, type Project } from '@openlisten/core';
import type { Job } from 'bullmq';
import { and, eq } from 'drizzle-orm';

import { runWithLease } from '../fairness/runWithLease.ts';
import { settleAdmission } from '../runtime/settleAdmission.ts';
import type { ProjectJobDeps, ProjectJobSpec, Runtime } from '../types.ts';
import { outstandingKey } from './outstandingKey.ts';
import { ownsOccurrence } from './ownsOccurrence.ts';

export async function runProjectJob<T>(
  deps: ProjectJobDeps,
  job: Job,
  token: string | undefined,
  spec: ProjectJobSpec,
  work: (runtime: Runtime, project: Project, signal: AbortSignal) => Promise<T>,
): Promise<
  T | { status: 'stale' | 'stopped' } | { status: 'skipped' | 'expired' }
> {
  const admission = await deps.registry.forProject(spec.projectId);
  if (admission.kind !== 'run')
    return settleAdmission(
      job,
      token,
      admission,
      () => Promise.resolve(),
      deps.now(),
    );
  const { runtime } = admission;
  const key = outstandingKey(deps.prefix, spec.family, runtime.workspaceId);
  return runWithLease(
    deps.lease(spec.queue, runtime, job, token),
    async (signal) => {
      const [project] = await deps.db
        .select()
        .from(schema.projects)
        .where(
          and(
            eq(schema.projects.id, spec.projectId),
            eq(schema.projects.draft, false),
          ),
        );
      if (
        project === undefined ||
        signal.aborted ||
        !(await ownsOccurrence(deps.redis, key, spec.identity, String(job.id)))
      )
        return { status: 'stale' };
      return work(runtime, project, signal).catch(
        (error: unknown): { status: 'stopped' } => {
          if (stoppedWork(error)) return { status: 'stopped' };
          throw error;
        },
      );
    },
  );
}
