'use server';

import { schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { requireSession } from '../auth/requireSession.ts';
import { packChoiceSchema, projectIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverPacks } from '../server/serverPacks.ts';
import type { ActionResult } from '../types.ts';
import { lockDraft } from './lockDraft.ts';

const { projects } = schema;

export async function saveRegionAction(
  projectId: string,
  packs: string[],
): Promise<ActionResult> {
  await requireSession();
  const id = projectIdSchema.safeParse(projectId);
  const chosen = packChoiceSchema.safeParse(packs);
  if (!id.success || !chosen.success) return { ok: false };
  const available = new Set((await serverPacks()).map((pack) => pack.id));
  if (!chosen.data.every((code) => available.has(code))) return { ok: false };
  const ok = await serverDb().transaction(async (tx) => {
    if (!(await lockDraft(tx, id.data))) return false;
    await tx
      .update(projects)
      .set({ packs: chosen.data })
      .where(eq(projects.id, id.data));
    return true;
  });
  return { ok };
}
