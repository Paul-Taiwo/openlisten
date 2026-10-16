'use server';

import { setHandled } from '@openlisten/core';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { recheckScope } from '../../auth/recheckScope.ts';
import { projectById } from '../../projects/projectById.ts';
import { markHandledInputSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { ActionResult } from '../../types.ts';

export async function markHandledAction(
  projectId: string,
  mentionId: string,
  handled: boolean,
): Promise<ActionResult> {
  const admitted = await admitScopedAction(
    ['triage'],
    { projectId },
    markHandledInputSchema,
    { mentionId, handled },
  );
  if (admitted.status !== 'admitted') return { ok: false };
  const { context, input } = admitted;
  const choice = await projectById(context.workspaceId, projectId);
  const current = choice?.current ?? null;
  if (current === null) return { ok: false };
  const updated = await serverDb().transaction(async (tx) =>
    (await recheckScope(tx, context))
      ? setHandled(tx, current.id, input.mentionId, input.handled)
      : null,
  );
  return { ok: updated !== null };
}
