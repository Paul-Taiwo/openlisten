import { SUGGEST_DISPATCH_JOB } from '../constants.ts';
import { runProjectJob } from '../project-jobs/runProjectJob.ts';
import { scheduleProjectJobs } from '../project-jobs/scheduleProjectJobs.ts';
import { jobLlm } from '../runtime/jobLlm.ts';
import { projectJobSchema } from '../schemas.ts';
import type {
  JobProcessor,
  ProcessorDeps,
  ProjectJobFamily,
} from '../types.ts';
import { discoverSuggestions } from './discoverSuggestions.ts';
import { planSuggestionJobs } from './planSuggestionJobs.ts';

export function processSuggestions(deps: ProcessorDeps): JobProcessor {
  const { db, redis, now } = deps;
  const logger = deps.logger.child({ module: 'suggestions' });
  const family: ProjectJobFamily = {
    name: 'suggestions',
    queue: deps.queues.suggestions,
    plan: (project, runtime, at) =>
      Promise.resolve(planSuggestionJobs(project, at)),
  };
  return async (job, token) => {
    if (job.name === SUGGEST_DISPATCH_JOB)
      return scheduleProjectJobs(await deps.projectControl(), family);
    const { projectId } = projectJobSchema.parse(job.data);
    return runProjectJob(
      deps.projectJobs,
      job,
      token,
      {
        family: 'suggestions',
        queue: 'suggestions',
        kind: 'suggest',
        projectId,
      },
      async (runtime, project, execution) => {
        const outcome = await discoverSuggestions(
          {
            db,
            redis,
            llm: jobLlm(runtime, execution.signal, execution.requested),
            config: runtime.config,
            limits: runtime.limits,
            logger,
            now,
          },
          projectId,
        );
        return {
          executed: outcome === 'suggested' || outcome === 'nothing-new',
          result: outcome,
        };
      },
    );
  };
}
