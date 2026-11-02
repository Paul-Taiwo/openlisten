'use server';

import { copyGroup, schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { recheckScope } from '../../auth/recheckScope.ts';
import { projectById } from '../../projects/projectById.ts';
import { relabelInputSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { ActionResult } from '../../types.ts';
import { getLabelOptions } from '../queries/getLabelOptions.ts';

const { labelCorrections, mentions } = schema;

export async function relabelAction(
  projectId: string,
  mentionId: string,
  labelId: string,
): Promise<ActionResult> {
  const admitted = await admitScopedAction(
    ['triage'],
    { projectId },
    relabelInputSchema,
    { mentionId, labelId },
  );
  if (admitted.status !== 'admitted') return { ok: false };
  const { context, input } = admitted;
  const choice = await projectById(context.workspaceId, projectId);
  const current = choice?.current ?? null;
  if (current === null) return { ok: false };
  const option = (await getLabelOptions(current.packs)).find(
    (candidate) => candidate.id === input.labelId,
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
      .where(
        and(
          eq(mentions.id, input.mentionId),
          eq(mentions.projectId, current.id),
        ),
      );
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
