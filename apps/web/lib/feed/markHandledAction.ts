'use server';

import { setHandled } from '@openlisten/core';

import { actionScope } from '../auth/actionScope.ts';
import { recheckScope } from '../auth/recheckScope.ts';
import { projectById } from '../projects/projectById.ts';
import { handledSchema, mentionIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { ActionResult } from '../types.ts';

export async function markHandledAction(
  projectId: string,
  mentionId: string,
  handled: boolean,
): Promise<ActionResult> {
  const context = await actionScope(['triage'], { projectId });
  if (context === null) return { ok: false };
  const id = mentionIdSchema.safeParse(mentionId);
  const state = handledSchema.safeParse(handled);
  const choice = await projectById(context.workspaceId, projectId);
  if (!id.success || !state.success || choice === null) return { ok: false };
  const { current } = choice;
  if (current === null) return { ok: false };
  const updated = await serverDb().transaction(async (tx) =>
    (await recheckScope(tx, context))
      ? setHandled(tx, current.id, id.data, state.data)
      : null,
  );
  return { ok: updated !== null };
}
