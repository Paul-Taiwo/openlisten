import 'server-only';

import { CORE_LABELS, schema } from '@openlisten/core';
import { and, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';

import { FEED_LIMIT } from '../../constants.ts';
import { sourceTypeSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { FeedParams, FeedResult } from '../../types.ts';
import { mentionAge } from '../mentionAge.ts';

const { mentions } = schema;

const handledByStatus = { open: false, handled: true, all: null } as const;

export async function getFeedMentions(
  projectId: string,
  params: FeedParams,
  now: Date,
): Promise<FeedResult> {
  const db = serverDb();
  const handled = handledByStatus[params.status];
  const parent = CORE_LABELS.find((core) => core === params.label);
  const rows = await db
    .select()
    .from(mentions)
    .where(
      and(
        eq(mentions.projectId, projectId),
        isNull(mentions.duplicateOf),
        handled === null ? undefined : eq(mentions.handled, handled),
        params.q === ''
          ? undefined
          : sql`to_tsvector('simple', ${mentions.text}) @@ websearch_to_tsquery('simple', ${params.q})`,
        params.label === null
          ? undefined
          : or(
              eq(mentions.label, params.label),
              parent === undefined
                ? undefined
                : eq(mentions.parentLabel, parent),
            ),
        params.source === null
          ? undefined
          : eq(mentions.sourceType, params.source),
        params.min === 0 ? undefined : gte(mentions.relevance, params.min),
      ),
    )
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
    handled: row.handled,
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
