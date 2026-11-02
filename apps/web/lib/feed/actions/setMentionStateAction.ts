'use server';

import { setMentionState, type MentionState } from '@openlisten/core';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { recheckScope } from '../../auth/recheckScope.ts';
import { projectById } from '../../projects/projectById.ts';
import { mentionStateInputSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { ActionResult } from '../../types.ts';

export async function setMentionStateAction(
  projectId: string,
  mentionId: string,
  state: MentionState,
): Promise<ActionResult> {
  const admitted = await admitScopedAction(
    ['triage'],
    { projectId },
    mentionStateInputSchema,
    { mentionId, state },
  );
  if (admitted.status !== 'admitted') return { ok: false };
  const { context, input } = admitted;
  const choice = await projectById(context.workspaceId, projectId);
  const current = choice?.current ?? null;
  if (current === null) return { ok: false };
  const updated = await serverDb().transaction(async (tx) =>
    (await recheckScope(tx, context))
      ? setMentionState(tx, current.id, input.mentionId, input.state)
      : null,
  );
  return { ok: updated !== null };
}
