import {
  briefSchedule,
  localDate,
  schema,
  type Project,
} from '@openlisten/core';
import { and, eq, gte } from 'drizzle-orm';

import {
  BRIEF_BUILD_JOB,
  BRIEF_DELIVER_JOB,
  MS_PER_DAY,
} from '../constants.ts';
import type { BriefDeps, ProjectJobRequest } from '../types.ts';
import { occurrenceIdentity } from '../project-jobs/occurrenceIdentity.ts';
import { briefPeriod } from './briefPeriod.ts';
import { dueBrief } from './dueBrief.ts';

const { briefs, sources } = schema;

export async function planBriefJobs(
  deps: Pick<BriefDeps, 'db' | 'config'>,
  project: Project,
  now: Date,
): Promise<ProjectJobRequest[]> {
  const schedule = briefSchedule(project, deps.config);
  const due = dueBrief(schedule, now);
  const period = briefPeriod(due, schedule.timezone);
  const earliest = localDate(
    new Date(now.getTime() - deps.config.BRIEF_LOOKBACK_DAYS * MS_PER_DAY),
    schedule.timezone,
  );
  const recent = await deps.db
    .select({
      date: briefs.date,
      destinations: briefs.destinations,
      sentTo: briefs.sentTo,
      rejectedTo: briefs.rejectedTo,
    })
    .from(briefs)
    .where(and(eq(briefs.projectId, project.id), gte(briefs.date, earliest)));
  const [listening] = await deps.db
    .select({ id: sources.id })
    .from(sources)
    .where(and(eq(sources.projectId, project.id), eq(sources.enabled, true)))
    .limit(1);
  const requests: ProjectJobRequest[] = [];
  if (
    listening !== undefined &&
    !recent.some((row) => row.date === period.date)
  )
    requests.push({
      kind: 'build',
      identity: occurrenceIdentity('build', project.id),
      name: BRIEF_BUILD_JOB,
      data: {
        period: {
          date: period.date,
          start: period.start.toISOString(),
          end: period.end.toISOString(),
        },
      },
    });
  const undelivered = recent.some((row) => {
    const settled = new Set([...row.sentTo, ...row.rejectedTo]);
    return row.destinations.some((destination) => !settled.has(destination));
  });
  if (undelivered)
    requests.push({
      kind: 'deliver',
      identity: occurrenceIdentity('deliver', project.id),
      name: BRIEF_DELIVER_JOB,
      data: {},
    });
  return requests;
}
