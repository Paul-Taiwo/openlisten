import { randomUUID } from 'node:crypto';

import { and, eq, inArray, sql } from 'drizzle-orm';

import {
  DESTINATION_CONNECTION_LOCK_PREFIX,
  DESTINATION_CREDENTIALS_PURPOSE,
  LINEAR_REFRESH_SKEW_MS,
} from '../constants.ts';
import { destinationCredentialsContext } from '../crypto/destinationCredentialsContext.ts';
import { openBound } from '../crypto/openBound.ts';
import { routeContext } from '../crypto/routeContext.ts';
import {
  destinationConnections,
  destinationRequests,
  oauthApplications,
  projects,
  routes,
  workspaces,
} from '../db/schema.ts';
import {
  linearCredentialsSchema,
  linearRouteOutputSchema,
} from '../schemas.ts';
import type {
  DbTransaction,
  LinearAccessRequest,
  LinearAccessResult,
  LinearClaim,
  LinearUnavailableReason,
} from '../types.ts';
import { openConnectionDetails } from './openConnectionDetails.ts';
import { openOAuthApplication } from './openOAuthApplication.ts';

export async function claimLinearAccess(
  tx: DbTransaction,
  key: string,
  request: LinearAccessRequest,
): Promise<
  | { kind: 'done'; result: LinearAccessResult }
  | { kind: 'claimed'; claim: LinearClaim }
> {
  const done = (reason: LinearUnavailableReason) => ({
    kind: 'done' as const,
    result: { status: 'unavailable' as const, reason },
  });
  const { routeId, projectId, workspaceId } = request;
  const [bound] = await tx
    .select({ connectionId: routes.connectionId })
    .from(routes)
    .where(and(eq(routes.id, routeId), eq(routes.projectId, projectId)));
  if (bound === undefined) return done('gone');
  if (bound.connectionId !== null)
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${DESTINATION_CONNECTION_LOCK_PREFIX + bound.connectionId}, 0))`,
    );
  const [route] = await tx
    .select({
      outputType: routes.outputType,
      outputConfig: routes.outputConfig,
      connectionId: routes.connectionId,
      workspaceId: projects.workspaceId,
      workspaceStatus: workspaces.status,
    })
    .from(routes)
    .innerJoin(projects, eq(projects.id, routes.projectId))
    .innerJoin(workspaces, eq(workspaces.id, projects.workspaceId))
    .where(and(eq(routes.id, routeId), eq(routes.projectId, projectId)));
  if (route?.workspaceId !== workspaceId || route.outputType !== 'linear')
    return done('gone');
  if (route.workspaceStatus !== 'active') return done('workspace');
  const output = openBound(
    route.outputConfig,
    key,
    routeContext(workspaceId, routeId),
    linearRouteOutputSchema,
  );
  if (output === null) return done('unreadable');
  if (!(await request.authorize(tx))) return done('scope');
  const base = { routeId, projectId, workspaceId, teamId: output.teamId };
  if ('apiKey' in output)
    return route.connectionId === null
      ? {
          kind: 'done',
          result: {
            status: 'ready',
            authorization: output.apiKey,
            expiresAt: null,
            binding: {
              ...base,
              connectionId: null,
              applicationId: null,
              generation: null,
              revision: null,
              applicationRevision: null,
            },
          },
        }
      : done('gone');
  if (
    route.connectionId !== output.connectionId ||
    route.connectionId !== bound.connectionId
  )
    return done('gone');
  const [row] = await tx
    .select({ connection: destinationConnections, app: oauthApplications })
    .from(destinationConnections)
    .innerJoin(
      oauthApplications,
      eq(oauthApplications.id, destinationConnections.applicationId),
    )
    .where(
      and(
        eq(destinationConnections.id, output.connectionId),
        eq(destinationConnections.projectId, projectId),
      ),
    )
    .for('update', { of: [destinationConnections] });
  if (
    row?.connection.provider !== 'linear' ||
    row.connection.state === 'disconnected'
  )
    return done('gone');
  const { connection, app } = row;
  if (connection.state === 'needs-reconnect') return done('reconnect');
  if (connection.admissionClosedAt !== null) return done('admission-closed');
  if (connection.refreshState === 'running') return done('refresh-busy');
  if (connection.refreshState === 'uncertain') return done('refresh-uncertain');
  const details = openConnectionDetails(connection, key, workspaceId);
  if (details === null) return done('unreadable');
  if (details.provider !== 'linear' || details.teamId !== output.teamId)
    return done('gone');
  if (!app.enabled) return done('paused-app');
  if (app.credentialErrorRevision === app.revision)
    return done('app-attention');
  if (connection.credentials === null || connection.accessExpiresAt === null)
    return done('unreadable');
  const current = openBound(
    connection.credentials,
    key,
    destinationCredentialsContext(
      DESTINATION_CREDENTIALS_PURPOSE,
      workspaceId,
      projectId,
      connection.id,
      connection.generation,
    ),
    linearCredentialsSchema,
  );
  if (current === null) return done('unreadable');
  const secrets = openOAuthApplication(app, key);
  if (secrets === null) return done('app-attention');
  const binding = {
    ...base,
    connectionId: connection.id,
    applicationId: app.id,
    generation: connection.generation,
    revision: connection.revision,
    applicationRevision: app.revision,
  };
  const now = request.now();
  if (
    connection.accessExpiresAt.getTime() >
    now.getTime() + LINEAR_REFRESH_SKEW_MS
  )
    return {
      kind: 'done',
      result: {
        status: 'ready',
        authorization: `Bearer ${current.accessToken}`,
        expiresAt: connection.accessExpiresAt,
        binding,
      },
    };
  if (
    connection.previousCredentialsExpiresAt !== null &&
    connection.previousCredentialsExpiresAt > now
  )
    return done('evidence-retained');
  const [unresolved] = await tx
    .select({ id: destinationRequests.id })
    .from(destinationRequests)
    .where(
      and(
        eq(destinationRequests.connectionId, connection.id),
        inArray(destinationRequests.state, ['running', 'uncertain']),
      ),
    );
  if (unresolved !== undefined) return done('request-busy');
  const owner = randomUUID();
  await tx
    .update(destinationConnections)
    .set({
      refreshState: 'running',
      refreshToken: owner,
      refreshStartedAt: now,
      refreshClaimRevision: connection.revision + 1,
      revision: connection.revision + 1,
      updatedAt: now,
    })
    .where(eq(destinationConnections.id, connection.id));
  return {
    kind: 'claimed',
    claim: {
      binding: { ...binding, revision: connection.revision + 1 },
      owner,
      grant: {
        clientId: secrets.clientId,
        clientSecret: secrets.clientSecret,
        refreshToken: current.refreshToken,
      },
      current,
      currentExpiresAt: connection.accessExpiresAt,
    },
  };
}
