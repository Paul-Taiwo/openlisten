'use server';

import { actionScope } from '../auth/actionScope.ts';
import { lockProject } from '../projects/lockProject.ts';
import { packChoiceSchema, projectIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverPacks } from '../server/serverPacks.ts';
import type { ActionResult } from '../types.ts';
import { applyRegion } from './applyRegion.ts';

export async function saveRegionAction(
  projectId: string,
  packs: string[],
): Promise<ActionResult> {
  const context = await actionScope(['manage-project'], { projectId });
  if (context === null) return { ok: false };
  const id = projectIdSchema.safeParse(projectId);
  const chosen = packChoiceSchema.safeParse(packs);
  if (!id.success || !chosen.success) return { ok: false };
  const installed = (await serverPacks()).map((pack) => pack.id);
  const ok = await serverDb().transaction(async (tx) => {
    const project = await lockProject(tx, context, id.data, true);
    if (project === null) return false;
    return applyRegion(tx, project, chosen.data, installed);
  });
  return { ok };
}
