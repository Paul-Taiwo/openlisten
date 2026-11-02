import 'server-only';

import { schema } from '@openlisten/core';
import { asc, eq, sql } from 'drizzle-orm';

import { KEYWORD_GROUPS_KEPT_BY_DEFAULT } from '../constants.ts';
import { serverDb } from '../server/serverDb.ts';
import type { KeywordChoice } from '../types.ts';

const { keywordSuggestions } = schema;

export async function keywordChoices(
  projectId: string,
): Promise<KeywordChoice[]> {
  const rows = await serverDb()
    .select()
    .from(keywordSuggestions)
    .where(eq(keywordSuggestions.projectId, projectId))
    .orderBy(
      sql`${keywordSuggestions.position} asc nulls last`,
      asc(keywordSuggestions.term),
    );
  return rows.map((row) => ({
    term: row.term,
    group: row.group,
    position: row.position,
    kept:
      row.status === 'pending'
        ? KEYWORD_GROUPS_KEPT_BY_DEFAULT.includes(row.group)
        : row.status === 'accepted',
  }));
}
