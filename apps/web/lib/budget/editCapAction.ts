'use server';

import { budgetMonth, schema } from '@openlisten/core';

import { requireSession } from '../auth/requireSession.ts';
import { projectById } from '../projects/projectById.ts';
import { capEditSchema } from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import type { ActionResult } from '../types.ts';
import { envCap } from './envCap.ts';

const { budgets } = schema;

export async function editCapAction(
  projectId: string,
  provider: string,
  capUsd: number,
): Promise<ActionResult> {
  await requireSession();
  const edit = capEditSchema.safeParse({ provider, capUsd });
  const choice = await projectById(projectId);
  if (!edit.success || choice === null) return { ok: false };
  const { current } = choice;
  if (current === null) return { ok: false };
  const ceiling = envCap(edit.data.provider, serverConfig());
  if (edit.data.capUsd > ceiling) return { ok: false };
  await serverDb()
    .insert(budgets)
    .values({
      projectId: current.id,
      provider: edit.data.provider,
      month: budgetMonth(new Date()),
      capUsd: ceiling,
      capOverrideUsd: edit.data.capUsd,
    })
    .onConflictDoUpdate({
      target: [budgets.projectId, budgets.provider, budgets.month],
      set: { capOverrideUsd: edit.data.capUsd },
    });
  return { ok: true };
}
