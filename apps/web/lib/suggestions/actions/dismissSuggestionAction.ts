'use server';

import { schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { PAID_PROJECT_CAPABILITIES } from '../../constants.ts';
import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { lockProject } from '../../projects/lockProject.ts';
import { suggestionTargetSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { SuggestionOutcome } from '../../types.ts';

const { keywordSuggestions } = schema;

export async function dismissSuggestionAction(
  projectId: string,
  suggestionId: string,
): Promise<SuggestionOutcome> {
  const admitted = await admitScopedAction(
    PAID_PROJECT_CAPABILITIES,
    { projectId },
    suggestionTargetSchema,
    { projectId, suggestionId },
  );
  if (admitted.status !== 'admitted') return 'invalid';
  const { context, input } = admitted;
  return serverDb().transaction(async (tx) => {
    if ((await lockProject(tx, context, input.projectId, false)) === null)
      return 'invalid';
    const [row] = await tx
      .select({ status: keywordSuggestions.status })
      .from(keywordSuggestions)
      .where(
        and(
          eq(keywordSuggestions.id, input.suggestionId),
          eq(keywordSuggestions.projectId, input.projectId),
        ),
      )
      .for('update');
    if (row === undefined) return 'invalid';
    if (row.status !== 'pending') return 'resolved';
    await tx
      .update(keywordSuggestions)
      .set({ status: 'dismissed' })
      .where(eq(keywordSuggestions.id, input.suggestionId));
    return 'ok';
  });
}
