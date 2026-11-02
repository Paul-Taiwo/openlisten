import { MINUTES_PER_DAY, schema, UNLABELLED } from '@openlisten/core';
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  gt,
  gte,
  isNotNull,
  isNull,
  lte,
  sql,
} from 'drizzle-orm';

import {
  MS_PER_MINUTE,
  NOT_HANDLE_CHARACTER,
  SPIKE_TOP_POSTS,
} from '../constants.ts';
import type { SpikeMeasure, SpikeSettings, Transaction } from '../types.ts';
import { foundersTagged } from './foundersTagged.ts';

const { mentions } = schema;

export async function measureSpike(
  tx: Transaction,
  projectId: string,
  settings: SpikeSettings,
  founders: Set<string>,
  now: Date,
): Promise<SpikeMeasure> {
  const windowStart = new Date(
    now.getTime() - settings.windowMinutes * MS_PER_MINUTE,
  );
  const baselineStart = new Date(
    windowStart.getTime() -
      settings.baselineDays * MINUTES_PER_DAY * MS_PER_MINUTE,
  );
  const counted = and(
    eq(mentions.projectId, projectId),
    isNull(mentions.duplicateOf),
    isNotNull(mentions.classifiedAt),
    gte(mentions.relevance, settings.minRelevance),
  );
  const weight = sql<number>`case coalesce(${mentions.parentLabel}, ${mentions.label}) ${sql.join(
    Object.entries(settings.weights).map(
      ([label, value]) => sql`when ${label} then ${value}::float8`,
    ),
    sql` `,
  )} else 0::float8 end`;
  const inWindow = and(
    counted,
    gt(mentions.createdAt, windowStart),
    lte(mentions.createdAt, now),
    sql`${weight} > 0`,
  );
  const tagged =
    founders.size === 0
      ? sql<boolean>`false`
      : sql<boolean>`${mentions.text} ~* ${`(^|${NOT_HANDLE_CHARACTER})@(${[...founders].join('|')})($|${NOT_HANDLE_CHARACTER})`}`;

  const [totals] = await tx
    .select({
      mentions: count(),
      weighted:
        sql<number>`coalesce(sum(${weight} * case when ${tagged} then ${settings.ceoTagWeight}::float8 else 1 end), 0)::float8`.mapWith(
          Number,
        ),
      founderTags: count(sql`case when ${tagged} then 1 end`),
      authors: countDistinct(
        sql`${mentions.sourceType} || ':' || lower(${mentions.author})`,
      ),
    })
    .from(mentions)
    .where(inWindow);
  const [baseline] = await tx
    .select({
      value: sql<number>`coalesce(sum(${weight}), 0)::float8`.mapWith(Number),
    })
    .from(mentions)
    .where(
      and(
        counted,
        gte(mentions.createdAt, baselineStart),
        lte(mentions.createdAt, windowStart),
      ),
    );
  const labels = await tx
    .select({ label: mentions.label, total: count() })
    .from(mentions)
    .where(inWindow)
    .groupBy(mentions.label);
  const topPosts = await tx
    .select({
      url: mentions.url,
      sourceType: mentions.sourceType,
      author: mentions.author,
      text: mentions.text,
      summary: mentions.summary,
      label: mentions.label,
      relevance: mentions.relevance,
      createdAt: mentions.createdAt,
    })
    .from(mentions)
    .where(inWindow)
    .orderBy(
      ...(founders.size === 0 ? [] : [desc(tagged)]),
      sql`${mentions.relevance} desc nulls last`,
      desc(mentions.createdAt),
    )
    .limit(SPIKE_TOP_POSTS);

  if (totals === undefined || baseline === undefined) {
    throw new Error('Spike counts returned no row');
  }
  const {
    mentions: total,
    weighted: weightedCount,
    founderTags,
    authors,
  } = totals;
  const baselinePerWindow =
    baseline.value /
    ((settings.baselineDays * MINUTES_PER_DAY) / settings.windowMinutes);
  return {
    triggered:
      weightedCount >= settings.minMentions &&
      weightedCount >= settings.baselineMultiplier * baselinePerWindow &&
      authors >= settings.minAuthors,
    mentions: total,
    authors,
    weightedCount,
    baselinePerWindow,
    founderTags,
    labelCounts: labels
      .map((row) => ({ label: row.label ?? UNLABELLED, count: row.total }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    topPosts: topPosts.map((post) => ({
      ...post,
      foundersTagged: foundersTagged(post.text, founders),
    })),
  };
}
