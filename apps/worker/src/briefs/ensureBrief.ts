import { schema, type Project } from '@openlisten/core';
import { briefSchema, briefText } from '@openlisten/outputs';
import { and, eq, inArray } from 'drizzle-orm';

import { lockProjectBrief } from '../locks/lockProjectBrief.ts';
import type { BriefDeps, BriefPeriod, StoredBrief } from '../types.ts';
import { briefDestinations } from './briefDestinations.ts';
import { composeBrief } from './composeBrief.ts';
import { draftBrief } from './draftBrief.ts';
import { gatherBriefMentions } from './gatherBriefMentions.ts';

const { briefs, mentions } = schema;

export async function ensureBrief(
  deps: BriefDeps,
  project: Project,
  period: BriefPeriod,
  now: () => Date,
): Promise<StoredBrief | null> {
  return deps.db.transaction(async (tx) => {
    await lockProjectBrief(tx, project.id);
    const [existing] = await tx
      .select({ id: briefs.id, data: briefs.data })
      .from(briefs)
      .where(
        and(eq(briefs.projectId, project.id), eq(briefs.date, period.date)),
      );
    if (existing !== undefined) {
      return {
        id: existing.id,
        brief: briefSchema.parse(existing.data),
        created: false,
      };
    }
    const gathered = await gatherBriefMentions(
      deps.db,
      project.id,
      period,
      deps.config,
    );
    if (
      gathered.mentions.length === 0 &&
      deps.config.BRIEF_QUIET_DAY === 'skip'
    ) {
      return null;
    }
    const brief = composeBrief(
      { id: project.id, name: project.name },
      period,
      gathered,
      await draftBrief(deps, project, gathered.mentions, now),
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
    return { id: row.id, brief, created: true };
  });
}
