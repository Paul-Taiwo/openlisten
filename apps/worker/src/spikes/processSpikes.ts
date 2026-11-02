import {
  SPIKE_CHECK_JOB,
  SPIKE_DELIVERY_RETRY_LOG,
  SPIKE_PROJECT_JOB,
} from '../constants.ts';
import { occurrenceIdentity } from '../project-jobs/occurrenceIdentity.ts';
import { runProjectJob } from '../project-jobs/runProjectJob.ts';
import { scheduleProjectJobs } from '../project-jobs/scheduleProjectJobs.ts';
import { spikeProjectJobSchema } from '../schemas.ts';
import type {
  JobProcessor,
  ProcessorDeps,
  ProjectJobFamily,
} from '../types.ts';
import { runSpikeProject } from './runSpikeProject.ts';

export function processSpikes(deps: ProcessorDeps): JobProcessor {
  const { db, outputs, now } = deps;
  const logger = deps.logger.child({ module: 'spikes' });
  const family: ProjectJobFamily = {
    name: 'spikes',
    queue: deps.queues.spikes,
    plan: (project, runtime, at) =>
      Promise.resolve([
        {
          kind: 'spike',
          identity: occurrenceIdentity('spike', project.id),
          name: SPIKE_PROJECT_JOB,
          data: { observedAt: at.toISOString() },
        },
      ]),
  };
  return async (job, token) => {
    if (job.name === SPIKE_CHECK_JOB)
      return scheduleProjectJobs(await deps.projectControl(), family);
    const { projectId, observedAt } = spikeProjectJobSchema.parse(job.data);
    return runProjectJob(
      deps.projectJobs,
      job,
      token,
      {
        family: 'spikes',
        queue: 'spikes',
        kind: 'spike',
        projectId,
      },
      async (runtime, project, execution) => {
        const outcome = await runSpikeProject(
          {
            db,
            outputs,
            logger,
            now,
            packs: runtime.packs,
            config: runtime.config,
            limits: runtime.limits,
            signal: execution.signal,
            onRequest: execution.requested,
            classifying: runtime.jev !== null || runtime.llm !== null,
          },
          project,
          observedAt,
        );
        if (outcome.retry !== null)
          logger.warn(
            { err: outcome.retry, projectId },
            SPIKE_DELIVERY_RETRY_LOG,
          );
        return {
          executed: true,
          result: {
            detected: outcome.detected,
            sent: outcome.sent,
            failed: outcome.failed,
          },
        };
      },
    );
  };
}
