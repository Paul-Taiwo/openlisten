'use server';

import { schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { actionScope } from '../auth/actionScope.ts';
import { PROJECT_SETTINGS_CAPABILITIES } from '../constants.ts';
import { changeCaps } from '../budget/changeCaps.ts';
import { costFormSchema, projectIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import { lockProject } from '../projects/lockProject.ts';
import type { CostForm, CostSaveOutcome } from '../types.ts';

const { sources } = schema;

export async function saveCostAction(
  projectId: string,
  form: CostForm,
): Promise<CostSaveOutcome> {
  const context = await actionScope(PROJECT_SETTINGS_CAPABILITIES, {
    projectId,
  });
  if (context === null) return 'invalid';
  const id = projectIdSchema.safeParse(projectId);
  const parsed = costFormSchema.safeParse(form);
  if (!id.success || !parsed.success) return 'invalid';
  const { xCapUsd, llmBudgetUsd, pollIntervalMinutes, password } = parsed.data;
  return serverDb().transaction(async (tx) => {
    if ((await lockProject(tx, context, id.data, true)) === null)
      return 'finished';
    const caps = await changeCaps(
      tx,
      context,
      id.data,
      { x: xCapUsd, llm: llmBudgetUsd },
      password,
    );
    if (caps !== 'ok') return caps;
    await tx
      .update(sources)
      .set({ pollIntervalMinutes })
      .where(and(eq(sources.projectId, id.data), eq(sources.type, 'x')));
    return 'ok';
  });
}
