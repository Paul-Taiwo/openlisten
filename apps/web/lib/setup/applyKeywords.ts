import 'server-only';

import { schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import type { DbTransaction, KeywordChoice } from '../types.ts';
import { keywordColumns } from './keywordColumns.ts';

const { keywordSuggestions, projects } = schema;

export async function applyKeywords(
  tx: DbTransaction,
  projectId: string,
  unique: KeywordChoice[],
): Promise<void> {
  await tx
    .delete(keywordSuggestions)
    .where(eq(keywordSuggestions.projectId, projectId));
  if (unique.length > 0)
    await tx.insert(keywordSuggestions).values(
      unique.map((choice) => ({
        projectId,
        term: choice.term,
        group: choice.group,
        position: choice.position,
        status: choice.kept ? ('accepted' as const) : ('dismissed' as const),
      })),
    );
  await tx
    .update(projects)
    .set(keywordColumns(unique))
    .where(eq(projects.id, projectId));
}
