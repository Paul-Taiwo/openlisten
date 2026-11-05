import 'server-only';

import { schema } from '@openlisten/core';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import { serverDb } from '../../server/serverDb.ts';
import type { KeywordChoice } from '../../types.ts';
import { liveChoices } from '../liveChoices.ts';

const { keywordSuggestions, projects } = schema;

export async function getLiveKeywordChoices(
  projectId: string,
): Promise<KeywordChoice[]> {
  const [project] = await serverDb()
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.id, projectId),
        eq(projects.draft, false),
        isNull(projects.deletedAt),
      ),
    );
  if (project === undefined) return [];
  const rows = await serverDb()
    .select()
    .from(keywordSuggestions)
    .where(eq(keywordSuggestions.projectId, projectId))
    .orderBy(
      sql`${keywordSuggestions.position} asc nulls last`,
      asc(keywordSuggestions.term),
    );
  return liveChoices(project, rows);
}
