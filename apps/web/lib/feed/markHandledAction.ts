'use server';

import { setHandled } from '@openlisten/core';

import { requireSession } from '../auth/requireSession.ts';
import { projectChoice } from '../projects/projectChoice.ts';
import { handledSchema, mentionIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { ActionResult } from '../types.ts';

export async function markHandledAction(
  mentionId: string,
  handled: boolean,
): Promise<ActionResult> {
  await requireSession();
  const id = mentionIdSchema.safeParse(mentionId);
  const state = handledSchema.safeParse(handled);
  const { current } = await projectChoice();
  if (!id.success || !state.success || current === null) return { ok: false };
  const updated = await setHandled(serverDb(), current.id, id.data, state.data);
  return { ok: updated !== null };
}
