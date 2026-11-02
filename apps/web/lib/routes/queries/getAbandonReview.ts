import 'server-only';

import {
  openConnectionDetails,
  schema,
  type WorkspaceContext,
} from '@openlisten/core';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { serverConfig } from '../../server/serverConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { AbandonReview } from '../../types.ts';
import { connectionLabels } from '../connectionLabels.ts';

const { destinationConnections, destinationRequests, projects, routes } =
  schema;

export async function getAbandonReview(
  context: WorkspaceContext,
  projectId: string,
  routeId: string,
): Promise<AbandonReview | null> {
  const key = serverConfig().ENCRYPTION_KEY;
  if (key === undefined) return null;
  const db = serverDb();
  const [row] = await db
    .select({
      name: routes.name,
      projectName: projects.name,
      connection: destinationConnections,
    })
    .from(routes)
    .innerJoin(projects, eq(projects.id, routes.projectId))
    .innerJoin(
      destinationConnections,
      and(
        eq(destinationConnections.id, routes.connectionId),
        eq(destinationConnections.projectId, routes.projectId),
      ),
    )
    .where(
      and(
        eq(routes.id, routeId),
        eq(routes.projectId, projectId),
        eq(projects.workspaceId, context.workspaceId),
      ),
    );
  if (
    row?.connection.provider !== 'linear' ||
    row.connection.admissionClosedAt === null
  )
    return null;
  const [unresolved] = await db
    .select({
      id: destinationRequests.id,
      state: destinationRequests.state,
      operation: destinationRequests.operation,
      issueId: destinationRequests.issueId,
      due: sql<boolean>`${destinationRequests.deadlineAt} <= clock_timestamp()`,
    })
    .from(destinationRequests)
    .where(
      and(
        eq(destinationRequests.connectionId, row.connection.id),
        inArray(destinationRequests.state, ['running', 'uncertain']),
      ),
    );
  const request =
    unresolved !== undefined &&
    (unresolved.state === 'uncertain' || unresolved.due)
      ? unresolved
      : null;
  if (request === null && row.connection.refreshState === 'idle') return null;
  return {
    routeId,
    name: row.name,
    projectName: row.projectName,
    ...connectionLabels(
      openConnectionDetails(row.connection, key, context.workspaceId),
    ),
    kind:
      request === null
        ? 'refresh'
        : request.operation === 'issue-create' ||
            request.operation === 'attachment-create'
          ? 'request'
          : 'check',
    reference:
      request === null
        ? null
        : { requestId: request.id, issueId: request.issueId },
  };
}
