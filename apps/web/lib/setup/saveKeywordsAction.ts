'use server';

import { schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { requireSession } from '../auth/requireSession.ts';
import { keywordChoicesSchema, projectIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { ActionResult, KeywordChoice } from '../types.ts';
import { handleTerm } from './handleTerm.ts';
import { isListeningTerm } from './isListeningTerm.ts';
import { lockDraft } from './lockDraft.ts';

const { keywordSuggestions, projects } = schema;

export async function saveKeywordsAction(
  projectId: string,
  choices: KeywordChoice[],
): Promise<ActionResult> {
  await requireSession();
  const id = projectIdSchema.safeParse(projectId);
  const parsed = keywordChoicesSchema.safeParse(choices);
  if (!id.success || !parsed.success) return { ok: false };
  const unique = [
    ...new Map(
      parsed.data.map((choice) => [choice.term.toLowerCase(), choice]),
    ).values(),
  ];
  const kept = unique.filter((choice) => choice.kept);
  const ok = await serverDb().transaction(async (tx) => {
    if (!(await lockDraft(tx, id.data))) return false;
    await tx
      .delete(keywordSuggestions)
      .where(eq(keywordSuggestions.projectId, id.data));
    if (unique.length > 0)
      await tx.insert(keywordSuggestions).values(
        unique.map((choice) => ({
          projectId: id.data,
          term: choice.term,
          group: choice.group,
          position: choice.position,
          status: choice.kept ? ('accepted' as const) : ('dismissed' as const),
        })),
      );
    await tx
      .update(projects)
      .set({
        keywords: unique.filter(isListeningTerm).map((choice) => choice.term),
        negativeKeywords: kept
          .filter((choice) => choice.group === 'negative')
          .map((choice) => choice.term),
        founderHandles: kept
          .filter((choice) => choice.group === 'founder')
          .map((choice) => handleTerm(choice.term))
          .filter((handle) => handle !== null),
      })
      .where(eq(projects.id, id.data));
    return true;
  });
  return { ok };
}
