import { and, eq, inArray, sql } from 'drizzle-orm';

import {
  DESTINATION_ABANDONED,
  DESTINATION_CONNECTION_LOCK_PREFIX,
  DESTINATION_CREDENTIALS_PURPOSE,
  DESTINATION_PREVIOUS_CREDENTIALS_PURPOSE,
  DESTINATION_TARGET,
  LINEAR_ABANDONED_EVIDENCE_MS,
  LINEAR_PAYLOAD_VERSION,
} from '../constants.ts';
import { abandonedCredentialsContext } from '../crypto/abandonedCredentialsContext.ts';
import { destinationCredentialsContext } from '../crypto/destinationCredentialsContext.ts';
import { encryptBound } from '../crypto/encryptBound.ts';
import { openBound } from '../crypto/openBound.ts';
import {
  destinationAbandonments,
  destinationConnections,
  destinationRequests,
  routes,
  securityEvents,
} from '../db/schema.ts';
import { lockRoute } from '../routes/lockRoute.ts';
import {
  linearCredentialsSchema,
  linearPreviousCredentialsSchema,
} from '../schemas.ts';
import type {
  AbandonOutcome,
  AbandonRequest,
  DbTransaction,
  LinearPreviousCredentials,
} from '../types.ts';
import { cleanupTarget } from './cleanupTarget.ts';
import { openConnectionDetails } from './openConnectionDetails.ts';
import { recordProviderCleanup } from './recordProviderCleanup.ts';

export async function abandonDestination(
  tx: DbTransaction,
  key: string,
  request: AbandonRequest,
): Promise<AbandonOutcome> {
  if (!request.acknowledged) return 'unacknowledged';
  const where = and(
    eq(routes.id, request.routeId),
    eq(routes.projectId, request.projectId),
  );
  await lockRoute(tx, request.routeId);
  const [reference] = await tx
    .select({ connectionId: routes.connectionId })
    .from(routes)
    .where(where);
  const connectionId = reference?.connectionId ?? null;
  if (connectionId === null) return 'missing';
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${DESTINATION_CONNECTION_LOCK_PREFIX + connectionId}, 0))`,
  );
  const [route] = await tx.select().from(routes).where(where).for('update');
  if (route?.connectionId !== connectionId) return 'missing';
  const [connection] = await tx
    .select()
    .from(destinationConnections)
    .where(eq(destinationConnections.id, connectionId))
    .for('update');
  if (connection?.provider !== 'linear') return 'missing';
  if (!(await request.authorizeConnected(tx))) return 'refused';
  if (
    connection.admissionClosedAt === null ||
    connection.admissionClosedRevision === null
  )
    return 'not-closed';
  const [unresolved] = await tx
    .select({
      id: destinationRequests.id,
      state: destinationRequests.state,
      operation: destinationRequests.operation,
      deadlineAt: destinationRequests.deadlineAt,
      due: sql<boolean>`${destinationRequests.deadlineAt} <= clock_timestamp()`,
    })
    .from(destinationRequests)
    .where(
      and(
        eq(destinationRequests.connectionId, connectionId),
        inArray(destinationRequests.state, ['running', 'uncertain']),
      ),
    )
    .for('update');
  const blocked =
    connection.refreshState !== 'idle' ||
    unresolved?.state === 'uncertain' ||
    unresolved?.due === true;
  if (!blocked) return 'not-unresolved';
  const seal = (
    role: Parameters<typeof abandonedCredentialsContext>[0],
    payload: LinearPreviousCredentials,
  ) =>
    encryptBound(
      JSON.stringify(payload),
      key,
      abandonedCredentialsContext(
        role,
        request.workspaceId,
        request.projectId,
        connectionId,
        connection.generation,
      ),
    );
  const currentContext = (purpose: string) =>
    destinationCredentialsContext(
      purpose,
      request.workspaceId,
      request.projectId,
      connectionId,
      connection.generation,
    );
  if (connection.credentials === null || connection.accessExpiresAt === null)
    return 'unreadable';
  const current = openBound(
    connection.credentials,
    key,
    currentContext(DESTINATION_CREDENTIALS_PURPOSE),
    linearCredentialsSchema,
  );
  const previous =
    connection.previousCredentials === null
      ? null
      : openBound(
          connection.previousCredentials,
          key,
          currentContext(DESTINATION_PREVIOUS_CREDENTIALS_PURPOSE),
          linearPreviousCredentialsSchema,
        );
  const details = openConnectionDetails(connection, key, request.workspaceId);
  if (
    current === null ||
    details === null ||
    (connection.previousCredentials !== null && previous === null)
  )
    return 'unreadable';
  const [clock] = await tx.execute<{ now: number }>(
    sql`select (extract(epoch from clock_timestamp()) * 1000)::float8 as now`,
  );
  if (clock === undefined) return 'unreadable';
  const acknowledgedAt = new Date(clock.now);
  await tx.insert(destinationAbandonments).values({
    connectionId,
    projectId: request.projectId,
    routeId: route.id,
    actorUserId: request.actorId,
    acknowledgedAt,
    generation: connection.generation,
    connectionRevision: connection.revision,
    admissionClosedRevision: connection.admissionClosedRevision,
    applicationId: connection.applicationId,
    refreshState: connection.refreshState,
    refreshOwner: connection.refreshToken,
    refreshStartedAt: connection.refreshStartedAt,
    refreshClaimRevision: connection.refreshClaimRevision,
    requestId: unresolved?.id ?? null,
    requestState: unresolved?.state ?? null,
    requestOperation: unresolved?.operation ?? null,
    requestDeadlineAt: unresolved?.deadlineAt ?? null,
    initialCurrent: seal('initial-current', {
      version: LINEAR_PAYLOAD_VERSION,
      accessToken: current.accessToken,
      refreshToken: current.refreshToken,
      scopes: current.scopes,
      accessExpiresAt: connection.accessExpiresAt.toISOString(),
    }),
    initialPrevious:
      previous === null ? null : seal('initial-previous', previous),
    credentialsDisposeAfter: new Date(clock.now + LINEAR_ABANDONED_EVIDENCE_MS),
  });
  await recordProviderCleanup(tx, key, {
    provider: 'linear',
    applicationId: connection.applicationId,
    projectId: request.projectId,
    sourceKind: 'connection',
    sourceId: connectionId,
    sourceGeneration: connection.generation,
    payload: null,
    target: cleanupTarget(details),
    now: acknowledgedAt,
  });
  await tx.delete(routes).where(where);
  await tx
    .update(destinationConnections)
    .set({
      state: 'disconnected',
      disconnectedAt: acknowledgedAt,
      credentials: null,
      accessExpiresAt: null,
      previousCredentials: null,
      previousCredentialsExpiresAt: null,
      refreshState: 'idle',
      refreshToken: null,
      refreshStartedAt: null,
      refreshClaimRevision: null,
      abandonedAt: acknowledgedAt,
      abandonedBy: request.actorId,
      revision: sql`${destinationConnections.revision} + 1`,
      updatedAt: acknowledgedAt,
    })
    .where(eq(destinationConnections.id, connectionId));
  await tx.insert(securityEvents).values({
    at: acknowledgedAt,
    actorUserId: request.actorId,
    workspaceId: request.workspaceId,
    operation: DESTINATION_ABANDONED,
    result: 'ok',
    targetType: DESTINATION_TARGET,
    targetId: route.id,
  });
  return 'abandoned';
}
