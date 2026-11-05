import { schema, type Config, type DbTransaction } from '@openlisten/core';
import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
} from 'drizzle-orm';

import { labelledMentions } from '../mentions/labelledMentions.ts';
import { MS_PER_DAY } from '../constants.ts';
import type { BriefMentions, BriefPeriod } from '../types.ts';

const { mentions } = schema;

export async function gatherBriefMentions(
  tx: DbTransaction,
  projectId: string,
  period: BriefPeriod,
  config: Config,
  now: Date,
): Promise<BriefMentions> {
  const inPeriod = and(
    eq(mentions.projectId, projectId),
    gt(mentions.foundAt, period.start),
    lte(mentions.foundAt, period.end),
  );
  const relevant = and(
    eq(mentions.projectId, projectId),
    gt(
      mentions.foundAt,
      new Date(period.end.getTime() - config.BRIEF_LOOKBACK_DAYS * MS_PER_DAY),
    ),
    lte(mentions.foundAt, period.end),
    isNull(mentions.duplicateOf),
    isNull(mentions.briefedAt),
    eq(mentions.dismissed, false),
    eq(mentions.handled, false),
    isNotNull(mentions.label),
    isNotNull(mentions.parentLabel),
    isNotNull(mentions.sentiment),
    gte(mentions.relevance, config.BRIEF_MIN_RELEVANCE),
  );
  const [seen] = await tx
    .select({ value: count() })
    .from(mentions)
    .where(inPeriod);
  if (seen === undefined) throw new Error('Brief count returned no row');
  const covered = await tx
    .update(mentions)
    .set({ briefedAt: now })
    .where(relevant)
    .returning({
      id: mentions.id,
      label: mentions.label,
      relevance: mentions.relevance,
      foundAt: mentions.foundAt,
    });
  const ranked = covered.toSorted(
    (a, b) =>
      (b.relevance ?? 0) - (a.relevance ?? 0) ||
      b.foundAt.getTime() - a.foundAt.getTime(),
  );
  const top = ranked.slice(0, config.BRIEF_MAX_MENTIONS).map(({ id }) => id);
  const rows =
    top.length === 0
      ? []
      : await tx
          .select({
            id: mentions.id,
            url: mentions.url,
            sourceType: mentions.sourceType,
            author: mentions.author,
            text: mentions.text,
            label: mentions.label,
            parentLabel: mentions.parentLabel,
            sentiment: mentions.sentiment,
            relevance: mentions.relevance,
            summary: mentions.summary,
            createdAt: mentions.createdAt,
          })
          .from(mentions)
          .where(inArray(mentions.id, top))
          .orderBy(desc(mentions.relevance), desc(mentions.foundAt));
  const overflow = new Map<string, number>();
  for (const { label } of ranked.slice(config.BRIEF_MAX_MENTIONS))
    if (label !== null) overflow.set(label, (overflow.get(label) ?? 0) + 1);
  return {
    mentionsSeen: seen.value,
    relevantCount: covered.length,
    mentions: labelledMentions(rows),
    overflow: [...overflow]
      .map(([label, total]) => ({ label, count: total }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  };
}
