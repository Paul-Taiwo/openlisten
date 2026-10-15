'use server';

import { requireSession } from '../auth/requireSession.ts';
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
  await requireSession();
  const edit = capEditSchema.safeParse({ provider, capUsd, password });
  const choice = await projectById(projectId);
  const current = choice?.current ?? null;
  if (!edit.success || current === null) return 'invalid';
  const { data } = edit;
  return serverDb().transaction(async (tx) =>
    changeCaps(tx, current.id, { [data.provider]: data.capUsd }, data.password),
  );
}
