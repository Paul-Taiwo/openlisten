'use server';

import { CAP_COLUMNS, schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { confirmAdminPassword } from '../auth/confirmAdminPassword.ts';
import { requireSession } from '../auth/requireSession.ts';
import { projectById } from '../projects/projectById.ts';
import { capEditSchema } from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import type { CapEditOutcome } from '../types.ts';
import { envCap } from './envCap.ts';

const { projects } = schema;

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
  return serverDb().transaction(async (tx) => {
    const column = CAP_COLUMNS[data.provider];
    const [row] = await tx
      .select({ cap: projects[column] })
      .from(projects)
      .where(eq(projects.id, current.id))
      .for('update');
    if (row === undefined) return 'invalid';
    const defaultCap = envCap(data.provider, serverConfig());
    if (
      (data.capUsd ?? defaultCap) > (row.cap ?? defaultCap) &&
      (data.password === null || !(await confirmAdminPassword(data.password)))
    )
      return 'password';
    await tx
      .update(projects)
      .set({ [column]: data.capUsd })
      .where(eq(projects.id, current.id));
    return 'ok';
  });
}
