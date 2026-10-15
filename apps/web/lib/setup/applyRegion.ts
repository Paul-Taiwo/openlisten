import 'server-only';

import { schema, type Project } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import type { DbTransaction } from '../types.ts';

const { projects } = schema;

export async function applyRegion(
  tx: DbTransaction,
  project: Project,
  packs: string[],
  installed: string[],
): Promise<boolean> {
  if (
    !packs.every(
      (code) => installed.includes(code) || project.packs.includes(code),
    )
  )
    return false;
  await tx.update(projects).set({ packs }).where(eq(projects.id, project.id));
  return true;
}
