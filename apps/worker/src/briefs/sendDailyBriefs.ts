import { briefSchedule, localDate, schema } from '@openlisten/core';
import { briefSchema } from '@openlisten/outputs';
import { and, eq, gte } from 'drizzle-orm';

import { BRIEF_WORKSPACE_FAILED_LOG, MS_PER_DAY } from '../constants.ts';
import type { BriefRunOutcome, BriefScan } from '../types.ts';
import { briefPeriod } from './briefPeriod.ts';
import { deliverBrief } from './deliverBrief.ts';
import { ensureBrief } from './ensureBrief.ts';
import { dueBrief } from './dueBrief.ts';

const { briefs, projects } = schema;

export async function sendDailyBriefs(
  scan: BriefScan,
): Promise<BriefRunOutcome> {
  const { now } = scan;
  const outcome: BriefRunOutcome = { built: 0, sent: 0, failed: 0 };
  let retry: Error | null = null;
  for (const project of await scan.db
    .select()
    .from(projects)
    .where(eq(projects.draft, false))) {
    const admission = await scan
      .runtimeFor(project.id)
      .catch((error: unknown) => {
        scan.logger.error(
          { err: error, projectId: project.id },
          BRIEF_WORKSPACE_FAILED_LOG,
        );
        retry ??= new Error('Brief workspace unavailable', { cause: error });
        return null;
      });
    if (admission?.kind !== 'run') continue;
    const { runtime } = admission;
    const deps = {
      db: scan.db,
      redis: scan.redis,
      outputs: scan.outputs,
      logger: scan.logger,
      now,
      llm: runtime.llm,
      config: runtime.config,
      limits: runtime.limits,
    };
    const { config } = runtime;
    const schedule = briefSchedule(project, config);
    const current = now();
    const due = dueBrief(schedule, current, config.BRIEF_TICK_MINUTES);
    try {
      if (
        due !== null &&
        (await ensureBrief(
          deps,
          project,
          briefPeriod(due, schedule.timezone),
          schedule.quietDay,
          now,
        ))
      )
        outcome.built += 1;
    } catch (error) {
      deps.logger.error(
        { err: error, projectId: project.id },
        'Brief build failed for this project; stored briefs still retry',
      );
      retry ??= new Error('Brief build failed', { cause: error });
    }
    try {
      const earliest = localDate(
        new Date(current.getTime() - config.BRIEF_LOOKBACK_DAYS * MS_PER_DAY),
        schedule.timezone,
      );
      const recent = await deps.db
        .select()
        .from(briefs)
        .where(
          and(eq(briefs.projectId, project.id), gte(briefs.date, earliest)),
        );
      for (const row of recent) {
        const settled = new Set([...row.sentTo, ...row.rejectedTo]);
        if (row.destinations.every((destination) => settled.has(destination))) {
          continue;
        }
        const delivered = await deliverBrief(
          deps,
          row.id,
          briefSchema.parse(row.data),
          row.destinations,
        );
        outcome.sent += delivered.sent;
        outcome.failed += delivered.failed;
        retry ??= delivered.retry;
      }
    } catch (error) {
      deps.logger.error(
        { err: error, projectId: project.id },
        'Brief delivery failed for this project; other projects continue',
      );
      retry ??= new Error('Brief delivery failed', { cause: error });
    }
  }
  if (retry !== null) throw retry;
  return outcome;
}
