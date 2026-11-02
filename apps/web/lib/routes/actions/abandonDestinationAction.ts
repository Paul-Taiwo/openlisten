'use server';

import {
  abandonDestination,
  DESTINATION_ABANDONED,
  lockSettings,
  safeErrorDiagnostic,
  type DbTransaction,
} from '@openlisten/core';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import { ABANDON_FAILED_LOG } from '../../constants.ts';
import { connectedRemovalAuthority } from '../../oauth/connectedRemovalAuthority.ts';
import { lockProject } from '../../projects/lockProject.ts';
import { abandonInputSchema } from '../../schemas.ts';
import { currentState } from '../../server/currentState.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type { AbandonActionOutcome } from '../../types.ts';
import { recoverable } from '../recoverable.ts';

export async function abandonDestinationAction(
  projectId: string,
  routeId: string,
  password: unknown,
  acknowledged: unknown,
): Promise<AbandonActionOutcome> {
  try {
    const admitted = await admitScopedAction(
      ['manage-routes'],
      { projectId },
      abandonInputSchema,
      { projectId, routeId, password, acknowledged },
    );
    if (admitted.status === 'refused') return 'failed';
    if (admitted.status === 'invalid') return 'invalid';
    const { context, input } = admitted;
    const scope = await settingsDb(context);
    if (!recoverable(scope.state)) return 'failed';
    const { workspaceId } = scope;
    const key = serverConfig().ENCRYPTION_KEY;
    if (key === undefined) return 'no-key';
    const gate = await stepUpGate(context, input.password);
    if (!gate.proven) return 'password';
    const live = connectedRemovalAuthority(context, workspaceId);
    const authorizeConnected = async (tx: DbTransaction) =>
      (await gate.holds(tx, ['manage-routes'])) && (await live(tx));
    return await serverDb().transaction(
      async (tx): Promise<AbandonActionOutcome> => {
        await lockSettings(tx, workspaceId);
        if (!recoverable(await currentState(tx, workspaceId))) return 'failed';
        if ((await lockProject(tx, context, input.projectId, false)) === null)
          return 'failed';
        const outcome = await abandonDestination(tx, key, {
          routeId: input.routeId,
          projectId: input.projectId,
          workspaceId,
          actorId: context.principal.userId,
          acknowledged: input.acknowledged,
          authorizeConnected,
        });
        if (outcome === 'abandoned') return 'ok';
        if (outcome === 'refused' || outcome === 'unacknowledged')
          return 'failed';
        return outcome;
      },
    );
  } catch (error) {
    serverLogger().error(
      { operation: DESTINATION_ABANDONED, ...safeErrorDiagnostic(error) },
      ABANDON_FAILED_LOG,
    );
    return 'failed';
  }
}
