import { schema, type Config, type Db } from '@openlisten/core';
import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  isNotNull,
  isNull,
  lte,
} from 'drizzle-orm';

import { labelledMentions } from '../mentions/labelledMentions.ts';
import { MS_PER_DAY } from '../constants.ts';
import type { BriefMentions, BriefPeriod } from '../types.ts';

const { mentions } = schema;

export async function gatherBriefMentions(
  db: Db,
  projectId: string,
  period: BriefPeriod,
  config: Config,
): Promise<BriefMentions> {
  const inPeriod = and(
    eq(mentions.projectId, projectId),
    gt(mentions.createdAt, period.start),
    lte(mentions.createdAt, period.end),
  );
  const relevant = and(
    eq(mentions.projectId, projectId),
    gt(
      mentions.createdAt,
      new Date(period.end.getTime() - config.BRIEF_LOOKBACK_DAYS * MS_PER_DAY),
    ),
    lte(mentions.createdAt, period.end),
    isNull(mentions.duplicateOf),
    isNull(mentions.briefedAt),
    eq(mentions.dismissed, false),
    isNotNull(mentions.label),
    isNotNull(mentions.parentLabel),
    isNotNull(mentions.sentiment),
    gte(mentions.relevance, config.BRIEF_MIN_RELEVANCE),
  );
  const [seen] = await db
    .select({ value: count() })
    .from(mentions)
    .where(inPeriod);
  const [kept] = await db
    .select({ value: count() })
    .from(mentions)
    .where(relevant);
  if (seen === undefined || kept === undefined) {
    throw new Error('Brief counts returned no row');
  }
  const rows = await db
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
    .where(relevant)
    .orderBy(desc(mentions.relevance), desc(mentions.createdAt))
    .limit(config.BRIEF_MAX_MENTIONS);
  return {
    mentionsSeen: seen.value,
    relevantCount: kept.value,
    mentions: labelledMentions(rows),
  };
}
