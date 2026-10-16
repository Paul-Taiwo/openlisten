'use server';

import { capRule, schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { actionScope } from '../auth/actionScope.ts';
import { stepUpGate } from '../auth/stepUpGate.ts';
import { readyConfig } from '../server/readyConfig.ts';
import { projectById } from '../projects/projectById.ts';
import { capEditSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { CapEditOutcome } from '../types.ts';
import { changeCaps } from './changeCaps.ts';
import { lockCapSettings } from './lockCapSettings.ts';

const { projects } = schema;

export async function editCapAction(
  projectId: string,
  provider: string,
  capUsd: number | null,
  password: string | null,
): Promise<CapEditOutcome> {
  const context = await actionScope(['manage-settings'], { projectId });
  if (context === null) return 'invalid';
  const ready = await readyConfig(context);
  if (ready === null) return 'invalid';
  const edit = capEditSchema.safeParse({ provider, capUsd, password });
  const choice = await projectById(context.workspaceId, projectId);
  const current = choice?.current ?? null;
  if (!edit.success || current === null) return 'invalid';
  const { data } = edit;
  const [stored] = await serverDb()
    .select({ x: projects.xCapUsd, llm: projects.llmBudgetUsd })
    .from(projects)
    .where(eq(projects.id, current.id));
  if (
    data.capUsd !== null &&
    data.capUsd !== stored?.[data.provider] &&
    data.capUsd > capRule(data.provider, ready.config, ready.limits).maxUsd
  )
    return 'limit';
  const gate = await stepUpGate(context, data.password);
  return serverDb().transaction(async (tx) => {
    const fresh = await lockCapSettings(tx, context.workspaceId);
    if (fresh === null) return 'invalid';
    return changeCaps(
      tx,
      context,
      fresh,
      current.id,
      { [data.provider]: data.capUsd },
      gate,
    );
  });
}
