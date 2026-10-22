import { and, eq, sql } from 'drizzle-orm';

import {
  DESTINATION_REMOVAL_EVIDENCE_MS,
  DESTINATION_REMOVED_UNREADABLE,
  DESTINATION_TARGET,
} from '../constants.ts';
import {
  destinationConnections,
  destinationRemovalEvidence,
  routes,
  securityEvents,
} from '../db/schema.ts';
import type {
  DbTransaction,
  OAuthProvider,
  RemovalEvidenceReason,
} from '../types.ts';
import { recordProviderCleanup } from './recordProviderCleanup.ts';

export async function removeUnreadable(
  tx: DbTransaction,
  key: string | undefined,
  removal: {
    route: { id: string; projectId: string; outputConfig: string };
    connection: {
      id: string;
      provider: OAuthProvider;
      applicationId: string;
      generation: number;
      credentials: string | null;
      accessExpiresAt: Date | null;
      previousCredentials: string | null;
      previousCredentialsExpiresAt: Date | null;
    };
    workspaceId: string;
    actorId: string;
    reason: RemovalEvidenceReason;
    now: Date;
  },
): Promise<void> {
  const { route, connection, now } = removal;
  await tx.insert(destinationRemovalEvidence).values({
    connectionId: connection.id,
    projectId: route.projectId,
    workspaceId: removal.workspaceId,
    routeId: route.id,
    provider: connection.provider,
    applicationId: connection.applicationId,
    generation: connection.generation,
    reason: removal.reason,
    actorUserId: removal.actorId,
    removedAt: now,
    routeOutput: route.outputConfig,
    credentials: connection.credentials,
    accessExpiresAt: connection.accessExpiresAt,
    previousCredentials: connection.previousCredentials,
    previousCredentialsExpiresAt: connection.previousCredentialsExpiresAt,
    disposeAfter: new Date(now.getTime() + DESTINATION_REMOVAL_EVIDENCE_MS),
  });
  await recordProviderCleanup(tx, key, {
    provider: connection.provider,
    applicationId: connection.applicationId,
    projectId: route.projectId,
    sourceKind: 'connection',
    sourceId: connection.id,
    sourceGeneration: connection.generation,
    payload: null,
    target: null,
    now,
  });
  await tx
    .delete(routes)
    .where(and(eq(routes.id, route.id), eq(routes.projectId, route.projectId)));
  await tx
    .update(destinationConnections)
    .set({
      state: 'disconnected',
      disconnectedAt: now,
      credentials: null,
      accessExpiresAt: null,
      previousCredentials: null,
      previousCredentialsExpiresAt: null,
      revision: sql`${destinationConnections.revision} + 1`,
      updatedAt: now,
    })
    .where(eq(destinationConnections.id, connection.id));
  await tx.insert(securityEvents).values({
    at: now,
    actorUserId: removal.actorId,
    workspaceId: removal.workspaceId,
    operation: DESTINATION_REMOVED_UNREADABLE,
    result: 'ok',
    targetType: DESTINATION_TARGET,
    targetId: route.id,
  });
}
