import 'server-only';

import { schema, type Project } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { KEYWORD_POSITION_MAX } from '../constants.ts';
import { keywordColumns } from '../setup/keywordColumns.ts';
import type { DbTransaction, KeywordChoice } from '../types.ts';
import { activeTerms } from './activeTerms.ts';

const { keywordSuggestions, projects } = schema;

export async function applyLiveKeywords(
  tx: DbTransaction,
  project: Project,
  unique: KeywordChoice[],
): Promise<void> {
  const columns = keywordColumns(unique);
  const before = activeTerms(project);
  const after = activeTerms(columns);
  const edited = new Map(
    unique.map((choice) => [choice.term.toLowerCase(), choice]),
  );
  const changes = [
    ...[...after]
      .filter(([key]) => !before.has(key))
      .map(([key, entry]) => ({
        term: entry.term,
        group: edited.get(key)?.group ?? entry.group,
        status: 'accepted' as const,
      })),
    ...[...before]
      .filter(([key]) => !after.has(key))
      .map(([, entry]) => ({ ...entry, status: 'dismissed' as const })),
  ];
  await tx.update(projects).set(columns).where(eq(projects.id, project.id));
  if (changes.length === 0) return;
  const rows = await tx
    .select({
      id: keywordSuggestions.id,
      term: keywordSuggestions.term,
      position: keywordSuggestions.position,
    })
    .from(keywordSuggestions)
    .where(eq(keywordSuggestions.projectId, project.id));
  let next = Math.max(-1, ...rows.map((row) => row.position ?? -1)) + 1;
  for (const change of changes) {
    const row = rows.find(
      (candidate) => candidate.term.toLowerCase() === change.term.toLowerCase(),
    );
    if (row === undefined) {
      await tx.insert(keywordSuggestions).values({
        projectId: project.id,
        ...change,
        position: next > KEYWORD_POSITION_MAX ? null : next,
      });
      next += 1;
    } else
      await tx
        .update(keywordSuggestions)
        .set({ status: change.status })
        .where(eq(keywordSuggestions.id, row.id));
  }
}
