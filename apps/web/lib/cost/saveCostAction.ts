'use server';

import { schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { actionScope } from '../auth/actionScope.ts';
import { stepUpGate } from '../auth/stepUpGate.ts';
import { readyConfig } from '../server/readyConfig.ts';
import { PROJECT_SETTINGS_CAPABILITIES } from '../constants.ts';
import { changeCaps } from '../budget/changeCaps.ts';
import { lockCapSettings } from '../budget/lockCapSettings.ts';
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
  const ready = await readyConfig(context);
  if (ready === null) return 'invalid';
  const id = projectIdSchema.safeParse(projectId);
  const parsed = costFormSchema.safeParse(form);
  if (!id.success || !parsed.success) return 'invalid';
  const { xCapUsd, llmBudgetUsd, pollIntervalMinutes, password } = parsed.data;
  const gate = await stepUpGate(context, password);
  return serverDb().transaction(async (tx) => {
    const fresh = await lockCapSettings(tx, context.workspaceId);
    if (fresh === null) return 'invalid';
    if ((await lockProject(tx, context, id.data, true)) === null)
      return 'finished';
    const xSource = and(eq(sources.projectId, id.data), eq(sources.type, 'x'));
    const [stored] = await tx
      .select({ pollIntervalMinutes: sources.pollIntervalMinutes })
      .from(sources)
      .where(xSource);
    if (
      pollIntervalMinutes !== null &&
      pollIntervalMinutes !== stored?.pollIntervalMinutes &&
      pollIntervalMinutes < fresh.limits.POLL_INTERVAL_FLOOR_MINUTES
    )
      return 'limit';
    const caps = await changeCaps(
      tx,
      context,
      fresh,
      id.data,
      { x: xCapUsd, llm: llmBudgetUsd },
      gate,
    );
    if (caps !== 'ok') return caps;
    await tx.update(sources).set({ pollIntervalMinutes }).where(xSource);
    return 'ok';
  });
}
