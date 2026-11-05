import { schema, type BriefQuietDay, type Project } from '@openlisten/core';
import { briefText } from '@openlisten/outputs';
import { and, eq } from 'drizzle-orm';

import { lockProjectBrief } from '../locks/lockProjectBrief.ts';
import type { BriefDeps, BriefPeriod } from '../types.ts';
import { briefDestinations } from './briefDestinations.ts';
import { composeBrief } from './composeBrief.ts';
import { draftBrief } from './draftBrief.ts';
import { gatherBriefMentions } from './gatherBriefMentions.ts';
import { gatherPileOns } from './gatherPileOns.ts';

const { briefs, sources } = schema;

export async function ensureBrief(
  deps: BriefDeps,
  project: Project,
  period: BriefPeriod,
  quietDay: BriefQuietDay,
  now: () => Date,
): Promise<boolean> {
  return deps.db.transaction(async (tx) => {
    await lockProjectBrief(tx, project.id);
    const [existing] = await tx
      .select({ id: briefs.id })
      .from(briefs)
      .where(
        and(eq(briefs.projectId, project.id), eq(briefs.date, period.date)),
      );
    if (existing !== undefined) return false;
    const [listening] = await tx
      .select({ id: sources.id })
      .from(sources)
      .where(and(eq(sources.projectId, project.id), eq(sources.enabled, true)))
      .limit(1);
    if (listening === undefined) return false;
    const gathered = await gatherBriefMentions(
      tx,
      project.id,
      period,
      deps.config,
      now(),
    );
    const pileOns = await gatherPileOns(
      deps.db,
      deps.logger,
      project.id,
      period,
    );
    if (
      gathered.mentions.length === 0 &&
      pileOns.length === 0 &&
      quietDay === 'skip'
    ) {
      return false;
    }
    const brief = composeBrief(
      { id: project.id, name: project.name },
      period,
      gathered,
      await draftBrief(deps, project, gathered.mentions, now),
      pileOns,
      deps.appUrl,
    );
    const [row] = await tx
      .insert(briefs)
      .values({
        projectId: project.id,
        date: period.date,
        body: briefText(brief),
        data: brief,
        destinations: await briefDestinations(deps.db, deps.config, project.id),
      })
      .returning({ id: briefs.id });
    if (row === undefined) throw new Error('Brief was not saved');
    return true;
  });
}
