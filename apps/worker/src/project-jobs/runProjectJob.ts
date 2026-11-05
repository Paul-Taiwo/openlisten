import { randomUUID } from 'node:crypto';

import { schema, stoppedWork, type Project } from '@openlisten/core';
import type { Job } from 'bullmq';
import { and, eq, isNull } from 'drizzle-orm';

import {
  BOOKKEEPING_FAILED_LOG,
  UNCERTAIN_EXECUTION_LOG,
} from '../constants.ts';
import { ProviderOutcomeError } from '../execution/providerOutcomeError.ts';
import { runWithLease } from '../fairness/runWithLease.ts';
import { deferBlocked } from '../runtime/deferBlocked.ts';
import { finalAttempt } from '../runtime/finalAttempt.ts';
import { settleAdmission } from '../runtime/settleAdmission.ts';
import type {
  ProjectExecution,
  ProjectJobDeps,
  ProjectWork,
  ProjectJobSpec,
  RunOutcome,
  Runtime,
} from '../types.ts';
import { claimRun } from './claimRun.ts';
import { occurrenceIdentity } from './occurrenceIdentity.ts';
import { recordRunOutcome } from './recordRunOutcome.ts';

export async function runProjectJob<T>(
  deps: ProjectJobDeps,
  job: Job,
  token: string | undefined,
  spec: ProjectJobSpec,
  work: (
    runtime: Runtime,
    project: Project,
    execution: ProjectExecution,
  ) => Promise<ProjectWork<T>>,
): Promise<
  | T
  | { status: 'stale' | 'stopped' | 'blocked' }
  | { status: 'skipped' | 'expired' }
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
  const occurrenceId = String(job.id);
  const scope = {
    family: spec.family,
    workspaceId: runtime.workspaceId,
    projectId: spec.projectId,
    kind: spec.kind,
  };
  return runWithLease(
    deps.lease(spec.queue, runtime, job, token),
    async (signal) => {
      const attempt = randomUUID();
      const claimed = await claimRun(
        deps.db,
        deps.redis,
        deps.prefix,
        scope,
        occurrenceIdentity(spec.kind, spec.projectId),
        occurrenceId,
        attempt,
        deps.now(),
      );
      if (claimed === 'blocked') return deferBlocked(job, token, deps.now());
      if (claimed === 'stale') return { status: 'stale' };
      const record = (outcome: RunOutcome) =>
        recordRunOutcome(
          deps.db,
          scope,
          occurrenceId,
          attempt,
          outcome,
          deps.now(),
        ).catch((bookkeeping: unknown) => {
          deps.logger.error(
            { err: bookkeeping, occurrenceId },
            BOOKKEEPING_FAILED_LOG,
          );
          return false;
        });
      const [project] = await deps.db
        .select()
        .from(schema.projects)
        .where(
          and(
            eq(schema.projects.id, spec.projectId),
            eq(schema.projects.draft, false),
            isNull(schema.projects.deletedAt),
            eq(schema.projects.sample, false),
          ),
        );
      if (project === undefined || signal.aborted) {
        await record(project === undefined ? 'stale' : 'stopped');
        return { status: project === undefined ? 'stale' : 'stopped' };
      }
      const progress = { requested: false };
      const execution = {
        signal,
        requested: () => {
          progress.requested = true;
        },
      };
      try {
        const { executed, result } = await work(runtime, project, execution);
        await record(
          executed && !execution.signal.aborted ? 'succeeded' : 'noop',
        );
        return result;
      } catch (error) {
        if (stoppedWork(error)) {
          await record('stopped');
          return { status: 'stopped' };
        }
        if (progress.requested && !(error instanceof ProviderOutcomeError)) {
          await record('uncertain');
          deps.logger.error(
            { err: error, occurrenceId },
            UNCERTAIN_EXECUTION_LOG,
          );
          throw error;
        }
        const final = finalAttempt(job);
        const attributable =
          error instanceof ProviderOutcomeError && error.attributable;
        await record(
          !final
            ? 'retrying'
            : attributable
              ? 'failed_provider'
              : 'failed_other',
        );
        throw error;
      }
    },
  );
}
