import { schema, type BriefQuietDay, type Project } from '@openlisten/core';
import { briefText } from '@openlisten/outputs';
import { and, eq, inArray } from 'drizzle-orm';

import { lockProjectBrief } from '../locks/lockProjectBrief.ts';
import type { BriefDeps, BriefPeriod } from '../types.ts';
import { briefDestinations } from './briefDestinations.ts';
import { composeBrief } from './composeBrief.ts';
import { draftBrief } from './draftBrief.ts';
import { gatherBriefMentions } from './gatherBriefMentions.ts';
import { gatherPileOns } from './gatherPileOns.ts';

const { briefs, mentions } = schema;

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
    const gathered = await gatherBriefMentions(
      deps.db,
      project.id,
      period,
      deps.config,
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
    if (gathered.mentions.length > 0) {
      await tx
        .update(mentions)
        .set({ briefedAt: now() })
        .where(
          inArray(
            mentions.id,
            gathered.mentions.map((mention) => mention.id),
          ),
        );
    }
    return true;
  });
}
