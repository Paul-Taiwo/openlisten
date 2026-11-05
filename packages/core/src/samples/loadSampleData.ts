import { and, eq, isNull, sql } from 'drizzle-orm';

import { budgetMonth } from '../budget/budgetMonth.ts';
import {
  MINUTES_PER_DAY,
  MINUTES_PER_HOUR,
  SAMPLE_LOCK_PREFIX,
} from '../constants.ts';
import { localDate } from '../dates/localDate.ts';
import {
  briefs,
  budgets,
  keywordSuggestions,
  mentions,
  projects,
  sources,
  spikes,
} from '../db/schema.ts';
import { contentHash } from '../mentions/contentHash.ts';
import { sampleDataSchema } from '../schemas.ts';
import type { Db, SampleDataRequest } from '../types.ts';
import sample from './zuripay.json' with { type: 'json' };

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = MINUTES_PER_DAY * MS_PER_MINUTE;
const MS_PER_HOUR = MINUTES_PER_HOUR * MS_PER_MINUTE;
const SAMPLE_TOP_POSTS = 3;

export async function loadSampleData(
  db: Db,
  request: SampleDataRequest,
): Promise<string | null> {
  const data = sampleDataSchema.parse(sample);
  const { workspaceId, now } = request;
  const minutesAgo = (minutes: number) =>
    new Date(now.getTime() - minutes * MS_PER_MINUTE);
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${SAMPLE_LOCK_PREFIX + workspaceId}, 0))`,
    );
    if (!(await request.authorize(tx))) return null;
    const [existing] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          eq(projects.sample, true),
          isNull(projects.deletedAt),
        ),
      );
    if (existing !== undefined) return existing.id;
    const [project] = await tx
      .insert(projects)
      .values({ ...data.project, workspaceId, sample: true })
      .returning({ id: projects.id });
    if (project === undefined)
      throw new Error('Sample project was not created');
    const projectId = project.id;
    await tx.insert(sources).values(
      data.sources.map((type) => ({
        projectId,
        type,
        enabled: false,
        config:
          type === 'rss' ? { url: 'https://zuripay.example/feed.xml' } : {},
      })),
    );
    const ids: string[] = [];
    for (const [index, seed] of data.mentions.entries()) {
      const classified = {
        relevance: seed.relevance,
        label: seed.label,
        parentLabel: seed.parent,
        sentiment: seed.sentiment,
        summary: seed.summary,
        labelConfidence: seed.label === null ? null : 1,
        classifiedAt: seed.label === null ? null : minutesAgo(seed.minutesAgo),
      };
      const [original] = await tx
        .insert(mentions)
        .values({
          projectId,
          sourceType: seed.source,
          externalId: `sample-${String(index)}`,
          url: `https://zuripay.example/sample/${String(index)}`,
          author: seed.author,
          text: seed.text,
          matchedKeywords: seed.matched,
          createdAt: minutesAgo(seed.minutesAgo),
          contentHash: contentHash(seed.text),
          handled: seed.handled ?? false,
          ...classified,
        })
        .returning({ id: mentions.id });
      if (original === undefined) throw new Error('Sample mention missing');
      ids.push(original.id);
      for (const [copyIndex, copy] of (seed.copies ?? []).entries())
        await tx.insert(mentions).values({
          projectId,
          sourceType: copy.source,
          externalId: `sample-${String(index)}-copy-${String(copyIndex)}`,
          url: `https://zuripay.example/sample/${String(index)}/copy/${String(copyIndex)}`,
          author: copy.author,
          text: seed.text,
          matchedKeywords: seed.matched,
          createdAt: minutesAgo(seed.minutesAgo + copyIndex + 1),
          contentHash: contentHash(seed.text),
          duplicateOf: original.id,
          ...classified,
        });
    }
    const month = budgetMonth(now);
    await tx
      .insert(budgets)
      .values(data.budgets.map((budget) => ({ ...budget, projectId, month })));
    const briefMention = (index: number) => {
      const seed = data.mentions[index];
      const id = ids[index];
      if (seed === undefined || id === undefined)
        throw new Error('Sample brief mention missing');
      return {
        id,
        url: `https://zuripay.example/sample/${String(index)}`,
        sourceType: seed.source,
        author: seed.author,
        text: seed.text,
        label: seed.label,
        parentLabel: seed.parent,
        sentiment: seed.sentiment,
        relevance: seed.relevance,
        summary: seed.summary,
        createdAt: minutesAgo(seed.minutesAgo).toISOString(),
      };
    };
    const summary = { id: projectId, name: data.project.name };
    const detectedAt = minutesAgo(data.spike.minutesAgo);
    const pileOn = data.mentions
      .map((seed, index) => ({ seed, index }))
      .filter(
        ({ seed }) =>
          seed.label === data.spike.label &&
          seed.minutesAgo >= data.spike.minutesAgo &&
          seed.minutesAgo < data.spike.minutesAgo + data.spike.windowMinutes,
      );
    const counts = {
      windowMinutes: data.spike.windowMinutes,
      mentions: pileOn.length,
      authors: new Set(pileOn.map(({ seed }) => seed.author)).size,
      founderTags: 0,
    };
    await tx.insert(spikes).values({
      projectId,
      detectedAt,
      cooldownUntil: new Date(
        now.getTime() + data.spike.openHours * MS_PER_HOUR,
      ),
      alert: {
        project: summary,
        detectedAt: detectedAt.toISOString(),
        ...counts,
        weightedCount: counts.mentions,
        baselinePerWindow: 0,
        labelCounts: [{ label: data.spike.label, count: counts.mentions }],
        topPosts: [...pileOn]
          .sort(
            (left, right) =>
              (right.seed.relevance ?? 0) - (left.seed.relevance ?? 0),
          )
          .slice(0, SAMPLE_TOP_POSTS)
          .map(({ index }) => {
            const post = briefMention(index);
            return {
              url: post.url,
              sourceType: post.sourceType,
              author: post.author,
              text: post.text,
              summary: post.summary,
              label: post.label,
              relevance: post.relevance,
              createdAt: post.createdAt,
              foundersTagged: [],
            };
          }),
        surge: null,
      },
    });
    await tx.insert(briefs).values(
      data.briefs.map((brief) => {
        const date = localDate(
          new Date(now.getTime() - brief.daysAgo * MS_PER_DAY),
          'UTC',
        );
        const periodStart = new Date(
          now.getTime() - (brief.daysAgo + 1) * MS_PER_DAY,
        );
        const periodEnd = new Date(now.getTime() - brief.daysAgo * MS_PER_DAY);
        return {
          projectId,
          date,
          body: brief.quiet ? 'Quiet day.' : 'Sample brief',
          data: {
            project: summary,
            date,
            periodStart: periodStart.toISOString(),
            periodEnd: periodEnd.toISOString(),
            mentionsSeen: brief.mentionsSeen,
            relevantCount: brief.relevantCount,
            overview: brief.overview,
            groups: brief.groups.map((group) => ({
              label: group.label,
              summary: group.summary,
              mentions: group.mentions.map(briefMention),
            })),
            actions: brief.actions.map((action) => ({
              mention: briefMention(action.mention),
              reason: action.reason,
            })),
            quiet: brief.quiet,
            pileOns:
              detectedAt > periodStart && detectedAt <= periodEnd
                ? [{ detectedAt: detectedAt.toISOString(), ...counts }]
                : [],
          },
        };
      }),
    );
    await tx
      .insert(keywordSuggestions)
      .values(data.suggestions.map((item) => ({ ...item, projectId })));
    return projectId;
  });
}
