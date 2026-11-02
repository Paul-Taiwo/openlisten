import 'server-only';

import { schema } from '@openlisten/core';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import { FEED_LIMIT } from '../../constants.ts';
import { sourceTypeSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { FeedParams, FeedResult } from '../../types.ts';
import { feedFilters } from '../feedFilters.ts';
import { mentionAge } from '../mentionAge.ts';
import { mentionState } from '../mentionState.ts';

const { mentions } = schema;

export async function getFeedMentions(
  projectId: string,
  params: FeedParams,
  now: Date,
): Promise<FeedResult> {
  const db = serverDb();
  const rows = await db
    .select()
    .from(mentions)
    .where(feedFilters(projectId, params))
    .orderBy(
      ...(params.sort === 'relevance'
        ? [sql`${mentions.relevance} desc nulls last`, desc(mentions.createdAt)]
        : [desc(mentions.createdAt)]),
    )
    .limit(FEED_LIMIT);
  let missingMention = false;
  let focusId: string | null = null;
  if (params.mention !== null) focusId = params.mention;
  if (
    params.mention !== null &&
    !rows.some((row) => row.id === params.mention)
  ) {
    const [requested] = await db
      .select({ id: mentions.id, duplicateOf: mentions.duplicateOf })
      .from(mentions)
      .where(
        and(eq(mentions.projectId, projectId), eq(mentions.id, params.mention)),
      );
    let originalId: string | null = null;
    if (requested !== undefined) {
      originalId = requested.id;
      if (requested.duplicateOf !== null) originalId = requested.duplicateOf;
    }
    const [original] =
      originalId === null
        ? []
        : await db
            .select()
            .from(mentions)
            .where(
              and(
                eq(mentions.projectId, projectId),
                eq(mentions.id, originalId),
              ),
            );
    if (original === undefined) {
      missingMention = true;
    } else {
      focusId = original.id;
      if (!rows.some((row) => row.id === original.id)) rows.unshift(original);
    }
  }
  const copies =
    rows.length === 0
      ? []
      : await db
          .select({
            duplicateOf: mentions.duplicateOf,
            sourceType: mentions.sourceType,
            author: mentions.author,
          })
          .from(mentions)
          .where(
            and(
              eq(mentions.projectId, projectId),
              inArray(
                mentions.duplicateOf,
                rows.map((row) => row.id),
              ),
            ),
          )
          .orderBy(desc(mentions.createdAt));
  const list = rows.map((row) => ({
    id: row.id,
    sourceType: sourceTypeSchema.parse(row.sourceType),
    url: row.url,
    author: row.author,
    text: row.text,
    age: mentionAge(row.createdAt, now),
    relevance: row.relevance,
    label: row.label,
    parentLabel: row.parentLabel,
    sentiment: row.sentiment,
    summary: row.summary,
    state: mentionState(row),
    matchedKeywords: row.matchedKeywords,
    copies: copies
      .filter((copy) => copy.duplicateOf === row.id)
      .map(({ sourceType, author }) => ({
        sourceType: sourceTypeSchema.parse(sourceType),
        author,
      })),
  }));
  return { mentions: list, missingMention, focusId };
}
