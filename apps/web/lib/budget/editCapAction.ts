'use server';

import { actionScope } from '../auth/actionScope.ts';
import { readyConfig } from '../server/readyConfig.ts';
import { projectById } from '../projects/projectById.ts';
import { capEditSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { CapEditOutcome } from '../types.ts';
import { changeCaps } from './changeCaps.ts';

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
  return serverDb().transaction(async (tx) =>
    changeCaps(
      tx,
      context,
      ready,
      current.id,
      { [data.provider]: data.capUsd },
      data.password,
    ),
  );
}
