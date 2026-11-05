'use server';

import {
  hideWorkspace,
  safeErrorDiagnostic,
  WORKSPACE_DELETED,
} from '@openlisten/core';
import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import { DELETE_WORKSPACE_FAILED_LOG } from '../../constants.ts';
import { deleteWorkspaceInputSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import type { DeleteWorkspaceOutcome } from '../../types.ts';

export async function deleteWorkspaceAction(
  workspaceId: string,
  input: unknown,
): Promise<DeleteWorkspaceOutcome> {
  try {
    const admitted = await admitScopedAction(
      ['manage-ownership'],
      { workspaceId },
      deleteWorkspaceInputSchema,
      input,
    );
    if (admitted.status === 'refused') return { status: 'forbidden' };
    if (admitted.status === 'invalid') return { status: 'invalid' };
    const { context } = admitted;
    const gate = await stepUpGate(context, admitted.input.password);
    if (!gate.proven) return { status: 'password' };
    return await serverDb().transaction(
      async (tx): Promise<DeleteWorkspaceOutcome> => {
        const outcome = await hideWorkspace(tx, {
          workspaceId: context.workspaceId,
          actorId: context.principal.userId,
          now: new Date(),
          name: admitted.input.confirmName,
          authorize: (live) => gate.holds(live, ['manage-ownership']),
        });
        if (outcome === 'refused' || outcome === 'missing')
          return { status: 'forbidden' };
        return { status: outcome };
      },
    );
  } catch (error) {
    serverLogger().error(
      { operation: WORKSPACE_DELETED, ...safeErrorDiagnostic(error) },
      DELETE_WORKSPACE_FAILED_LOG,
    );
    return { status: 'failed' };
  }
}
