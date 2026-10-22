import { and, eq, sql } from 'drizzle-orm';

import {
  DESTINATION_CONNECTION_LOCK_PREFIX,
  DESTINATION_DISCONNECTED,
  DESTINATION_TARGET,
  DISCORD_WEBHOOK_PATH,
} from '../constants.ts';
import {
  destinationConnections,
  routes,
  securityEvents,
} from '../db/schema.ts';
import type { CleanupPayload, DbTransaction } from '../types.ts';
import { openBound } from '../crypto/openBound.ts';
import { routeContext } from '../crypto/routeContext.ts';
import { lockRoute } from '../routes/lockRoute.ts';
import { linearRouteOutputSchema } from '../schemas.ts';
import { cleanupTarget } from './cleanupTarget.ts';
import { linearDisconnectBarrier } from './linearDisconnectBarrier.ts';
import { openConnectionDetails } from './openConnectionDetails.ts';
import { openWebhookOutput } from './openWebhookOutput.ts';
import { recordProviderCleanup } from './recordProviderCleanup.ts';
import { removeUnreadable } from './removeUnreadable.ts';

export async function removeDestination(
  tx: DbTransaction,
  key: string | undefined,
  request: {
    routeId: string;
    projectId: string;
    workspaceId: string;
    actorId: string;
    now: Date;
    authorizeConnected: (tx: DbTransaction) => Promise<boolean>;
  },
): Promise<
  | 'refused'
  | 'removed'
  | 'manual'
  | 'manual-slack'
  | 'manual-linear'
  | 'manual-unreadable'
  | 'missing'
  | 'busy'
  | 'needs-resolution'
> {
  const where = and(
    eq(routes.id, request.routeId),
    eq(routes.projectId, request.projectId),
  );
  await lockRoute(tx, request.routeId);
  const [reference] = await tx
    .select({ connectionId: routes.connectionId })
    .from(routes)
    .where(where);
  if (reference === undefined) return 'missing';
  if (reference.connectionId === null) {
    const [manual] = await tx.select().from(routes).where(where).for('update');
    if (manual === undefined) return 'missing';
    if (manual.connectionId !== null) return 'missing';
    await tx.delete(routes).where(where);
    return 'removed';
  }
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${DESTINATION_CONNECTION_LOCK_PREFIX + reference.connectionId}, 0))`,
  );
  const [route] = await tx.select().from(routes).where(where).for('update');
  if (route?.connectionId !== reference.connectionId) return 'missing';
  const [connection] = await tx
    .select()
    .from(destinationConnections)
    .where(eq(destinationConnections.id, reference.connectionId))
    .for('update');
  if (connection === undefined) return 'missing';
  if (!(await request.authorizeConnected(tx))) return 'refused';
  if (connection.provider === 'linear') {
    const barrier = await linearDisconnectBarrier(tx, connection, request.now);
    if (barrier !== 'drained') return barrier;
  }
  const details =
    key === undefined
      ? null
      : openConnectionDetails(connection, key, request.workspaceId);
  const webhookUrl =
    key === undefined || details?.provider === 'linear'
      ? null
      : openWebhookOutput(route, key, request.workspaceId);
  const linearOutput =
    key === undefined || details?.provider !== 'linear'
      ? null
      : openBound(
          route.outputConfig,
          key,
          routeContext(request.workspaceId, route.id),
          linearRouteOutputSchema,
        );
  if (
    key === undefined ||
    details === null ||
    (details.provider === 'linear'
      ? linearOutput === null
      : webhookUrl === null)
  ) {
    await removeUnreadable(tx, key, {
      route,
      connection,
      workspaceId: request.workspaceId,
      actorId: request.actorId,
      reason: key === undefined ? 'no-key' : 'unreadable',
      now: request.now,
    });
    return 'manual-unreadable';
  }
  const webhook = webhookUrl === null ? null : URL.parse(webhookUrl);
  const discord = webhook?.pathname.match(DISCORD_WEBHOOK_PATH) ?? null;
  let payload: CleanupPayload | null = null;
  if (details.provider === 'slack' && details.configurationUrl !== null)
    payload = {
      operation: 'slack-manual',
      configurationUrl: details.configurationUrl,
    };
  if (
    details.provider === 'discord' &&
    webhook?.protocol === 'https:' &&
    webhook.hostname === 'discord.com' &&
    webhook.port === '' &&
    webhook.username === '' &&
    webhook.password === '' &&
    webhook.search === '' &&
    webhook.hash === '' &&
    discord?.[1] === details.webhookId &&
    discord[2] !== undefined
  )
    payload = {
      operation: 'discord-webhook-delete',
      webhookId: details.webhookId,
      webhookToken: discord[2],
    };
  await recordProviderCleanup(tx, key, {
    provider: connection.provider,
    applicationId: connection.applicationId,
    projectId: request.projectId,
    sourceKind: 'connection',
    sourceId: connection.id,
    sourceGeneration: connection.generation,
    payload,
    target: cleanupTarget(details),
    now: request.now,
  });
  await tx.delete(routes).where(where);
  await tx
    .update(destinationConnections)
    .set({
      state: 'disconnected',
      disconnectedAt: request.now,
      credentials: null,
      accessExpiresAt: null,
      previousCredentials: null,
      previousCredentialsExpiresAt: null,
      revision: sql`${destinationConnections.revision} + 1`,
      updatedAt: request.now,
    })
    .where(eq(destinationConnections.id, connection.id));
  await tx.insert(securityEvents).values({
    at: request.now,
    actorUserId: request.actorId,
    workspaceId: request.workspaceId,
    operation: DESTINATION_DISCONNECTED,
    result: 'ok',
    targetType: DESTINATION_TARGET,
    targetId: route.id,
  });
  if (details.provider === 'slack') return 'manual-slack';
  if (details.provider === 'linear') return 'manual-linear';
  return payload === null ? 'manual' : 'removed';
}
