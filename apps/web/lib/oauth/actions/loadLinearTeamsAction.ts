'use server';

import {
  discoverLinearTeams,
  OAUTH_REQUEST_TIMEOUT_MS,
  safeErrorDiagnostic,
  workspaceFetch,
} from '@openlisten/core';
import { listLinearTeams } from '@openlisten/outputs';

import { cookies } from 'next/headers';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { CONNECT_FAILED_LOG, SESSION_COOKIE } from '../../constants.ts';
import { loadLinearTeamsInputSchema } from '../../schemas.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverLogger } from '../../server/serverLogger.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type { LinearTeamsOutcome } from '../../types.ts';
import { scopeWorkspace } from '../../workspaces/scopeWorkspace.ts';
import { callbackUrl } from '../callbackUrl.ts';
import { liveRouteAuthority } from '../liveRouteAuthority.ts';
import { getSampleProject } from '../../projects/queries/getSampleProject.ts';

export async function loadLinearTeamsAction(
  projectId: string,
  intentId: string,
  more: boolean,
): Promise<LinearTeamsOutcome> {
  try {
    const admitted = await admitScopedAction(
      ['manage-routes'],
      { projectId },
      loadLinearTeamsInputSchema,
      { intentId, more },
    );
    if (admitted.status !== 'admitted') return 'failed';
    if (await getSampleProject(projectId)) return 'failed';
    const { context, input } = admitted;
    const { principal } = context;
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (principal.kind !== 'session' || token === undefined) return 'failed';
    const scope = await settingsDb(context);
    if (scope.state !== 'ready') return 'failed';
    const { ENCRYPTION_KEY: key, APP_URL } = serverConfig();
    if (key === undefined) return 'failed';
    const selected = await scopeWorkspace(serverDb(), principal.userId, null);
    if (selected.status !== 'ok') return 'failed';
    const authority = liveRouteAuthority(token, principal.sessionId);
    const db = serverDb();
    const fetch = workspaceFetch(db, scope.workspaceId, 'provider-oauth');
    const result = await discoverLinearTeams(
      db,
      key,
      {
        intentId: input.intentId,
        projectId,
        workspaceId: scope.workspaceId,
        actorId: principal.userId,
        sessionId: principal.sessionId,
        selectedWorkspaceId: selected.workspace.id,
        redirectUriFor: (provider) => callbackUrl(provider, APP_URL),
        clock: () => new Date(),
        more: input.more,
        authorize: (tx) => authority(tx, scope.workspaceId),
      },
      (authorization, after) =>
        listLinearTeams(authorization, after, {
          fetch,
          now: () => new Date(),
          timeoutMs: OAUTH_REQUEST_TIMEOUT_MS,
        }),
    );
    return result.status;
  } catch (error) {
    serverLogger().error(
      {
        operation: 'destination-connect.linear-teams',
        ...safeErrorDiagnostic(error),
      },
      CONNECT_FAILED_LOG,
    );
    return 'failed';
  }
}
