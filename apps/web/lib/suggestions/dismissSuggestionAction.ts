'use server';

import { schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { requireSession } from '../auth/requireSession.ts';
import { lockProject } from '../projects/lockProject.ts';
import { projectIdSchema, suggestionIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { SuggestionOutcome } from '../types.ts';

const { keywordSuggestions } = schema;

export async function dismissSuggestionAction(
  projectId: string,
  suggestionId: string,
): Promise<SuggestionOutcome> {
  await requireSession();
  const project = projectIdSchema.safeParse(projectId);
  const suggestion = suggestionIdSchema.safeParse(suggestionId);
  if (!project.success || !suggestion.success) return 'invalid';
  return serverDb().transaction(async (tx) => {
    if ((await lockProject(tx, project.data, false)) === null) return 'invalid';
    const [row] = await tx
      .select({ status: keywordSuggestions.status })
      .from(keywordSuggestions)
      .where(
        and(
          eq(keywordSuggestions.id, suggestion.data),
          eq(keywordSuggestions.projectId, project.data),
        ),
      )
      .for('update');
    if (row === undefined) return 'invalid';
    if (row.status !== 'pending') return 'resolved';
    await tx
      .update(keywordSuggestions)
      .set({ status: 'dismissed' })
      .where(eq(keywordSuggestions.id, suggestion.data));
    return 'ok';
  });
}
