import type { Project } from '@openlisten/core';

import {
  BRIEF_BUILD_JOB,
  BRIEF_DELIVERY_RETRY_LOG,
  BRIEFS_JOB,
} from '../constants.ts';
import { runProjectJob } from '../project-jobs/runProjectJob.ts';
import { scheduleProjectJobs } from '../project-jobs/scheduleProjectJobs.ts';
import { jobLlm } from '../runtime/jobLlm.ts';
import { briefBuildJobSchema, projectJobSchema } from '../schemas.ts';
import type {
  BriefPeriod,
  JobProcessor,
  ProcessorDeps,
  ProjectExecution,
  ProjectJobFamily,
  Runtime,
} from '../types.ts';
import { planBriefJobs } from './planBriefJobs.ts';
import { runBriefProject } from './runBriefProject.ts';

export function processBriefs(deps: ProcessorDeps): JobProcessor {
  const { appUrl, db, redis, outputs, now } = deps;
  const logger = deps.logger.child({ module: 'briefs' });
  const family: ProjectJobFamily = {
    name: 'briefs',
    queue: deps.queues.briefs,
    plan: (project, runtime, at) =>
      planBriefJobs({ db, config: runtime.config }, project, at),
  };
  const work = async (
    runtime: Runtime,
    project: Project,
    period: BriefPeriod | null,
    execution: ProjectExecution,
  ) => {
    const { signal } = execution;
    const outcome = await runBriefProject(
      {
        appUrl,
        db,
        redis,
        outputs,
        logger,
        now,
        llm: jobLlm(runtime, signal, execution.requested),
        config: runtime.config,
        limits: runtime.limits,
        signal,
        onRequest: execution.requested,
      },
      project,
      period,
    );
    if (outcome.retry !== null)
      logger.warn(
        { err: outcome.retry, projectId: project.id },
        BRIEF_DELIVERY_RETRY_LOG,
      );
    return {
      executed:
        period === null
          ? outcome.sent > 0 && outcome.retry === null
          : outcome.built > 0,
      result: {
        built: outcome.built,
        sent: outcome.sent,
        failed: outcome.failed,
      },
    };
  };
  return async (job, token) => {
    if (job.name === BRIEFS_JOB)
      return scheduleProjectJobs(await deps.projectControl(), family);
    if (job.name === BRIEF_BUILD_JOB) {
      const { projectId, period } = briefBuildJobSchema.parse(job.data);
      return runProjectJob(
        deps.projectJobs,
        job,
        token,
        {
          family: 'briefs',
          queue: 'briefs',
          kind: 'build',
          projectId,
        },
        (runtime, project, execution) =>
          work(runtime, project, period, execution),
      );
    }
    const { projectId } = projectJobSchema.parse(job.data);
    return runProjectJob(
      deps.projectJobs,
      job,
      token,
      {
        family: 'briefs',
        queue: 'briefs',
        kind: 'deliver',
        projectId,
      },
      (runtime, project, execution) => work(runtime, project, null, execution),
    );
  };
}
