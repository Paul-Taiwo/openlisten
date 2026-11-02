'use server';

import {
  cancelDestinationConnect,
  safeErrorDiagnostic,
} from '@openlisten/core';

import { cookies } from 'next/headers';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { CONNECT_FAILED_LOG, SESSION_COOKIE } from '../../constants.ts';
import { cancelConnectInputSchema } from '../../schemas.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import { liveRouteAuthority } from '../liveRouteAuthority.ts';

export async function cancelConnectAction(
  projectId: string,
  intentId: string,
): Promise<'ok' | 'missing' | 'failed'> {
  try {
    const admitted = await admitScopedAction(
      ['manage-routes'],
      { projectId },
      cancelConnectInputSchema,
      { intentId },
    );
    if (admitted.status !== 'admitted') return 'failed';
    const { context, input } = admitted;
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (context.principal.kind !== 'session' || token === undefined)
      return 'failed';
    const outcome = await cancelDestinationConnect(serverDb(), process.env, {
      intentId: input.intentId,
      projectId,
      actorId: context.principal.userId,
      sessionId: context.principal.sessionId,
      now: new Date(),
      authorize: liveRouteAuthority(token, context.principal.sessionId),
    });
    if (outcome === 'cancelled') return 'ok';
    return outcome === 'missing' ? 'missing' : 'failed';
  } catch (error) {
    serverLogger().error(
      {
        operation: 'destination-connect.cancel',
        ...safeErrorDiagnostic(error),
      },
      CONNECT_FAILED_LOG,
    );
    return 'failed';
  }
}
