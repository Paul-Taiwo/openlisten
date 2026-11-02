'use server';

import { safeErrorDiagnostic, startDestinationConnect } from '@openlisten/core';

import { cookies } from 'next/headers';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { CONNECT_FAILED_LOG, SESSION_COOKIE } from '../../constants.ts';
import { startConnectInputSchema } from '../../schemas.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import type { StartConnectOutcome } from '../../types.ts';
import { callbackUrl } from '../callbackUrl.ts';
import { liveRouteAuthority } from '../liveRouteAuthority.ts';
import { getSampleProject } from '../../projects/queries/getSampleProject.ts';

export async function startConnectAction(
  projectId: string,
  provider: unknown,
): Promise<StartConnectOutcome> {
  try {
    const admitted = await admitScopedAction(
      ['manage-routes'],
      { projectId },
      startConnectInputSchema,
      { provider },
    );
    if (admitted.status !== 'admitted') return { status: 'refused' };
    if (await getSampleProject(projectId)) return { status: 'refused' };
    const { context, input } = admitted;
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (context.principal.kind !== 'session' || token === undefined)
      return { status: 'refused' };
    const redirectUri = callbackUrl(input.provider, serverConfig().APP_URL);
    if (redirectUri === null) return { status: 'unavailable' };
    return await startDestinationConnect(serverDb(), process.env, {
      provider: input.provider,
      projectId,
      actorId: context.principal.userId,
      sessionId: context.principal.sessionId,
      redirectUri,
      now: new Date(),
      authorize: liveRouteAuthority(token, context.principal.sessionId),
    });
  } catch (error) {
    serverLogger().error(
      { operation: 'destination-connect.start', ...safeErrorDiagnostic(error) },
      CONNECT_FAILED_LOG,
    );
    return { status: 'failed' };
  }
}
