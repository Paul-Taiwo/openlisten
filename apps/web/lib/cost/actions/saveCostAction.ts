'use server';

import { schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import { readyConfig } from '../../server/readyConfig.ts';
import { PROJECT_SETTINGS_CAPABILITIES } from '../../constants.ts';
import { changeCaps } from '../../budget/changeCaps.ts';
import { lockCapSettings } from '../../budget/lockCapSettings.ts';
import { saveCostInputSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import { lockProject } from '../../projects/lockProject.ts';
import type { CostForm, CostSaveOutcome } from '../../types.ts';

const { sources } = schema;

export async function saveCostAction(
  projectId: string,
  form: CostForm,
): Promise<CostSaveOutcome> {
  const admitted = await admitScopedAction(
    PROJECT_SETTINGS_CAPABILITIES,
    { projectId },
    saveCostInputSchema,
    { projectId, form },
  );
  if (admitted.status !== 'admitted') return 'invalid';
  const { context, input } = admitted;
  const ready = await readyConfig(context);
  if (ready === null) return 'invalid';
  const { xCapUsd, llmBudgetUsd, pollIntervalMinutes, password } = input.form;
  const gate = await stepUpGate(context, password);
  return serverDb().transaction(async (tx) => {
    const fresh = await lockCapSettings(tx, context.workspaceId);
    if (fresh === null) return 'invalid';
    if ((await lockProject(tx, context, input.projectId, true)) === null)
      return 'finished';
    const xSource = and(
      eq(sources.projectId, input.projectId),
      eq(sources.type, 'x'),
    );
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
      input.projectId,
      { x: xCapUsd, llm: llmBudgetUsd },
      gate,
    );
    if (caps !== 'ok') return caps;
    await tx.update(sources).set({ pollIntervalMinutes }).where(xSource);
    return 'ok';
  });
}
