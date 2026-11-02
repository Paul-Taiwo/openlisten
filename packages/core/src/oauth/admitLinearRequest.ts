import { randomUUID } from 'node:crypto';

import { and, eq, inArray, sql } from 'drizzle-orm';

import {
  DESTINATION_CONNECTION_LOCK_PREFIX,
  LINEAR_REQUEST_MARGIN_MS,
} from '../constants.ts';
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
import { lockRoute } from '../routes/lockRoute.ts';
import { linearRouteOutputSchema } from '../schemas.ts';
import type {
  Db,
  LinearAdmission,
  LinearAdmissionRequest,
  LinearUnavailableReason,
} from '../types.ts';
import { openOAuthApplication } from './openOAuthApplication.ts';

export async function admitLinearRequest(
  db: Db,
  key: string,
  request: LinearAdmissionRequest,
): Promise<LinearAdmission> {
  const withdrawn = (reason: LinearUnavailableReason): LinearAdmission => ({
    status: 'withdrawn',
    reason,
  });
  const { binding } = request;
  const budgetMs = request.timeoutMs + LINEAR_REQUEST_MARGIN_MS;
  return db.transaction(async (tx): Promise<LinearAdmission> => {
    await lockRoute(tx, binding.routeId);
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${DESTINATION_CONNECTION_LOCK_PREFIX + binding.connectionId}, 0))`,
    );
    const [row] = await tx
      .select({
        route: routes,
        workspaceId: projects.workspaceId,
        workspaceStatus: workspaces.status,
        connection: destinationConnections,
        app: oauthApplications,
      })
      .from(routes)
      .innerJoin(projects, eq(projects.id, routes.projectId))
      .innerJoin(workspaces, eq(workspaces.id, projects.workspaceId))
      .innerJoin(
        destinationConnections,
        and(
          eq(destinationConnections.id, routes.connectionId),
          eq(destinationConnections.projectId, routes.projectId),
        ),
      )
      .innerJoin(
        oauthApplications,
        eq(oauthApplications.id, destinationConnections.applicationId),
      )
      .where(
        and(
          eq(routes.id, binding.routeId),
          eq(routes.projectId, binding.projectId),
        ),
      );
    if (
      row?.workspaceId !== binding.workspaceId ||
      row.route.connectionId !== binding.connectionId
    )
      return withdrawn('gone');
    const { route, connection, app } = row;
    if (row.workspaceStatus !== 'active') return withdrawn('workspace');
    const output = openBound(
      route.outputConfig,
      key,
      routeContext(binding.workspaceId, route.id),
      linearRouteOutputSchema,
    );
    if (output === null) return withdrawn('unreadable');
    if (
      !('connectionId' in output) ||
      output.connectionId !== binding.connectionId ||
      output.teamId !== binding.teamId
    )
      return withdrawn('gone');
    if (connection.state === 'needs-reconnect') return withdrawn('reconnect');
    if (connection.state !== 'active') return withdrawn('gone');
    if (connection.admissionClosedAt !== null)
      return withdrawn('admission-closed');
    if (connection.refreshState !== 'idle') return withdrawn('refresh-busy');
    if (
      connection.generation !== binding.generation ||
      connection.revision !== binding.revision ||
      app.id !== binding.applicationId ||
      app.revision !== binding.applicationRevision
    )
      return withdrawn('lost');
    if (!app.enabled) return withdrawn('paused-app');
    if (
      app.credentialErrorRevision === app.revision ||
      openOAuthApplication(app, key) === null
    )
      return withdrawn('app-attention');
    if (!(await request.authorize(tx))) return withdrawn('scope');
    const [unresolved] = await tx
      .select({ id: destinationRequests.id })
      .from(destinationRequests)
      .where(
        and(
          eq(destinationRequests.connectionId, connection.id),
          inArray(destinationRequests.state, ['running', 'uncertain']),
        ),
      );
    if (unresolved !== undefined) return withdrawn('request-busy');
    const [clock] = await tx.execute<{ now: number }>(
      sql`select (extract(epoch from clock_timestamp()) * 1000)::float8 as now`,
    );
    if (clock === undefined) return withdrawn('lost');
    const admittedAt = new Date(clock.now);
    const deadline = new Date(clock.now + budgetMs);
    if (request.expiresAt <= deadline) return withdrawn('short-lifetime');
    const requestId = randomUUID();
    const owner = randomUUID();
    await tx.insert(destinationRequests).values({
      id: requestId,
      owner,
      connectionId: connection.id,
      projectId: binding.projectId,
      routeId: binding.routeId,
      generation: connection.generation,
      connectionRevision: connection.revision,
      applicationId: app.id,
      operation: request.operation,
      issueId: request.issueId,
      state: 'running',
      admittedAt,
      deadlineAt: deadline,
    });
    return {
      status: 'admitted',
      permit: {
        requestId,
        owner,
        routeId: binding.routeId,
        connectionId: connection.id,
        generation: connection.generation,
        operation: request.operation,
        dispatchBy: new Date(clock.now + LINEAR_REQUEST_MARGIN_MS),
        authorization: request.authorization,
      },
    };
  });
}
