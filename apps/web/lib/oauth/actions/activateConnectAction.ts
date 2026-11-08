'use server';

import {
  consumeStagedConnect,
  lockSettings,
  safeErrorDiagnostic,
} from '@openlisten/core';
import { RouteLimitError, addRoute } from '@openlisten/outputs';

import { cookies } from 'next/headers';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import {
  CONNECT_ACTIVATION_PROVIDERS,
  CONNECT_FAILED_LOG,
  SESSION_COOKIE,
} from '../../constants.ts';
import { lockProject } from '../../projects/lockProject.ts';
import { activateConnectInputSchema } from '../../schemas.ts';
import { currentState } from '../../server/currentState.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type { ConnectRouteInput, ConnectSaveOutcome } from '../../types.ts';
import { scopeWorkspace } from '../../workspaces/scopeWorkspace.ts';
import { callbackUrl } from '../callbackUrl.ts';
import { liveRouteAuthority } from '../liveRouteAuthority.ts';
import { getSampleProject } from '../../projects/queries/getSampleProject.ts';

export async function activateConnectAction(
  projectId: string,
  intentId: string,
  teamId: string | null,
  route: ConnectRouteInput,
  draft = false,
): Promise<ConnectSaveOutcome> {
  try {
    const admitted = await admitScopedAction(
      ['manage-routes'],
      { projectId },
      activateConnectInputSchema,
      { projectId, draft, intentId, teamId, route },
    );
    if (admitted.status === 'refused') return 'failed';
    if (admitted.status === 'invalid') return 'invalid';
    if (await getSampleProject(projectId)) return 'failed';
    const { context, input } = admitted;
    const { principal } = context;
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (principal.kind !== 'session' || token === undefined) return 'failed';
    const authority = liveRouteAuthority(token, principal.sessionId);
    const scope = await settingsDb(context);
    if (scope.state !== 'ready') return 'failed';
    const key = serverConfig().ENCRYPTION_KEY;
    if (key === undefined) return 'no-key';
    const selected = await scopeWorkspace(serverDb(), principal.userId, null);
    if (selected.status !== 'ok') return 'failed';
    const { APP_URL } = serverConfig();
    return await serverDb().transaction(
      async (tx): Promise<ConnectSaveOutcome> => {
        await lockSettings(tx, scope.workspaceId);
        if ((await currentState(tx, scope.workspaceId)) !== 'ready')
          return 'failed';
        if (
          (await lockProject(tx, context, input.projectId, input.draft)) ===
          null
        )
          return 'failed';
        if (!(await authority(tx, scope.workspaceId))) return 'failed';
        const consumed = await consumeStagedConnect(tx, key, {
          intentId: input.intentId,
          projectId: input.projectId,
          workspaceId: scope.workspaceId,
          actorId: principal.userId,
          sessionId: principal.sessionId,
          selectedWorkspaceId: selected.workspace.id,
          redirectUriFor: (provider) => callbackUrl(provider, APP_URL),
          now: new Date(),
          providers: CONNECT_ACTIVATION_PROVIDERS,
          authorize: (locked) => authority(locked, scope.workspaceId),
          teamId: input.teamId,
        });
        if (consumed.status === 'unsupported') return 'unavailable';
        if (consumed.status === 'stale') return 'stale-teams';
        if (consumed.status === 'expired') return 'missing';
        if (consumed.status === 'refused') return 'failed';
        if (consumed.status !== 'consumed') return consumed.status;
        await addRoute(tx, key, {
          id: consumed.routeId,
          connectionId: consumed.connectionId,
          projectId: input.projectId,
          name: input.route.name,
          match: input.route.match,
          output: consumed.output,
          briefs:
            consumed.output.kind === 'linear' ? false : input.route.briefs,
        });
        return 'ok';
      },
    );
  } catch (error) {
    if (error instanceof RouteLimitError) return 'full';
    serverLogger().error(
      {
        operation: 'destination-connect.activate',
        ...safeErrorDiagnostic(error),
      },
      CONNECT_FAILED_LOG,
    );
    return 'failed';
  }
}
