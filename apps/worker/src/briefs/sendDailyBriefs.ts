import { schema } from '@openlisten/core';
import { briefSchema } from '@openlisten/outputs';
import { and, eq, gte } from 'drizzle-orm';

import { MS_PER_DAY } from '../constants.ts';
import type { BriefDeps, BriefRunOutcome } from '../types.ts';
import { briefPeriod } from './briefPeriod.ts';
import { deliverBrief } from './deliverBrief.ts';
import { ensureBrief } from './ensureBrief.ts';

const { briefs, projects } = schema;

export async function sendDailyBriefs(
  deps: BriefDeps,
): Promise<BriefRunOutcome> {
  const now = deps.now ?? (() => new Date());
  const { config } = deps;
  const period = briefPeriod(now(), config.BRIEF_TIMEZONE);
  const earliest = briefPeriod(
    new Date(period.end.getTime() - config.BRIEF_LOOKBACK_DAYS * MS_PER_DAY),
    config.BRIEF_TIMEZONE,
  ).date;
  const outcome: BriefRunOutcome = { built: 0, sent: 0, failed: 0 };
  let retry: Error | null = null;
  for (const project of await deps.db.select().from(projects)) {
    try {
      const stored = await ensureBrief(deps, project, period, now);
      if (stored?.created === true) outcome.built += 1;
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
        'Brief failed for this project; other projects continue',
      );
      retry ??= new Error('Brief failed', { cause: error });
    }
  }
  if (retry !== null) throw retry;
  return outcome;
}
