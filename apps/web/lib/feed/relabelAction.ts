'use server';

import { copyGroup, schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { actionScope } from '../auth/actionScope.ts';
import { recheckScope } from '../auth/recheckScope.ts';
import { projectById } from '../projects/projectById.ts';
import { labelIdSchema, mentionIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { ActionResult } from '../types.ts';
import { labelOptions } from './labelOptions.ts';

const { labelCorrections, mentions } = schema;

export async function relabelAction(
  projectId: string,
  mentionId: string,
  labelId: string,
): Promise<ActionResult> {
  const context = await actionScope(['triage'], { projectId });
  if (context === null) return { ok: false };
  const id = mentionIdSchema.safeParse(mentionId);
  const label = labelIdSchema.safeParse(labelId);
  const choice = await projectById(context.workspaceId, projectId);
  if (!id.success || !label.success || choice === null) return { ok: false };
  const { current } = choice;
  if (current === null) return { ok: false };
  const option = (await labelOptions(current.packs)).find(
    (candidate) => candidate.id === label.data,
  );
  if (option === undefined) return { ok: false };
  return serverDb().transaction(async (tx) => {
    if (!(await recheckScope(tx, context))) return { ok: false };
    const [selected] = await tx
      .select({
        id: mentions.id,
        duplicateOf: mentions.duplicateOf,
        label: mentions.label,
        parentLabel: mentions.parentLabel,
      })
      .from(mentions)
      .where(and(eq(mentions.id, id.data), eq(mentions.projectId, current.id)));
    if (selected === undefined) return { ok: false };
    if (selected.label === option.id) return { ok: true };
    let originalId = selected.id;
    if (selected.duplicateOf !== null) originalId = selected.duplicateOf;
    await tx
      .update(mentions)
      .set({ label: option.id, parentLabel: option.parent })
      .where(copyGroup(current.id, originalId));
    await tx.insert(labelCorrections).values({
      mentionId: originalId,
      fromLabel: selected.label,
      fromParentLabel: selected.parentLabel,
      toLabel: option.id,
      toParentLabel: option.parent,
      correctedAt: new Date(),
      correctedBy: context.principal.userId,
    });
    return { ok: true };
  });
}
