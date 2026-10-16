import {
  briefSchedule,
  localDate,
  schema,
  type Project,
} from '@openlisten/core';
import { briefSchema } from '@openlisten/outputs';
import { and, eq, gte } from 'drizzle-orm';

import { MS_PER_DAY } from '../constants.ts';
import type { BriefDeps, BriefPeriod, BriefProjectOutcome } from '../types.ts';
import { deliverBrief } from './deliverBrief.ts';
import { ensureBrief } from './ensureBrief.ts';

const { briefs } = schema;

export async function runBriefProject(
  deps: BriefDeps,
  project: Project,
  period: BriefPeriod | null,
): Promise<BriefProjectOutcome> {
  const { config } = deps;
  const outcome: BriefProjectOutcome = {
    built: 0,
    sent: 0,
    failed: 0,
    retry: null,
  };
  const schedule = briefSchedule(project, config);
  if (
    period !== null &&
    !deps.signal.aborted &&
    (await ensureBrief(deps, project, period, schedule.quietDay, deps.now))
  )
    outcome.built += 1;
  const earliest = localDate(
    new Date(deps.now().getTime() - config.BRIEF_LOOKBACK_DAYS * MS_PER_DAY),
    schedule.timezone,
  );
  const recent = await deps.db
    .select()
    .from(briefs)
    .where(and(eq(briefs.projectId, project.id), gte(briefs.date, earliest)));
  for (const row of recent) {
    const settled = new Set([...row.sentTo, ...row.rejectedTo]);
    if (row.destinations.every((destination) => settled.has(destination)))
      continue;
    const delivered = await deliverBrief(
      deps,
      row.id,
      briefSchema.parse(row.data),
      row.destinations,
    );
    outcome.sent += delivered.sent;
    outcome.failed += delivered.failed;
    outcome.retry ??= delivered.retry;
  }
  return outcome;
}
