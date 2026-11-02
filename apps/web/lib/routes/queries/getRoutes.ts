import 'server-only';

import {
  OAUTH_PROVIDERS,
  openConnectionDetails,
  readOAuthApplications,
  readProviderCleanup,
  schema,
  type CleanupCursor,
  type OAuthApplicationSummary,
  type WorkspaceContext,
} from '@openlisten/core';
import { eq, sql } from 'drizzle-orm';

import { getLabelOptions } from '../../feed/queries/getLabelOptions.ts';
import { CONNECT_ACTIVATION_PROVIDERS } from '../../constants.ts';
import { callbackUrl } from '../../oauth/callbackUrl.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import { settingsDb } from '../../server/settingsDb.ts';
import type {
  ConnectCard,
  ConnectionView,
  RoutesData,
  SetupDraft,
} from '../../types.ts';
import { connectionHealth } from '../connectionHealth.ts';
import { connectionLabels } from '../connectionLabels.ts';
import { routeActivity } from '../routeActivity.ts';
import { routeRepairs } from '../routeRepairs.ts';
import { routesBlocked } from '../routesBlocked.ts';

const {
  destinationConnections,
  destinationRequests,
  oauthApplications,
  routes,
} = schema;

function availability(
  app: OAuthApplicationSummary | undefined,
  provider: ConnectCard['provider'],
  appUrl: string,
): ConnectCard['availability'] {
  if (!CONNECT_ACTIVATION_PROVIDERS.includes(provider)) return 'unsupported';
  if (callbackUrl(provider, appUrl) === null) return 'needs-https';
  if (app === undefined || app.status === 'missing') return 'app-missing';
  return app.status === 'saved' && app.enabled && !app.credentialError
    ? 'ready'
    : 'app-attention';
}

export async function getRoutes(
  context: WorkspaceContext,
  draft: Pick<SetupDraft, 'id' | 'packs'>,
  cleanupBefore: CleanupCursor | null = null,
): Promise<RoutesData> {
  const db = serverDb();
  const { ENCRYPTION_KEY: key, APP_URL } = serverConfig();
  const [scope, rows, labels, connections, apps, cleanup] = await Promise.all([
    settingsDb(context),
    db
      .select({
        id: routes.id,
        name: routes.name,
        kind: routes.outputType,
        match: routes.match,
        briefs: routes.briefs,
        connectionId: routes.connectionId,
        lastSentAt:
          sql<Date | null>`(select max(d.updated_at) from deliveries d where d.route_id = ${routes}.id and d.status = 'sent')`.mapWith(
            (value: string | Date | null) =>
              value === null ? null : new Date(value),
          ),
        checked:
          sql<number>`(select count(*) from mentions m where m.project_id = ${routes}.project_id and m.duplicate_of is null and m.classified_at > ${routes}.created_at)`.mapWith(
            Number,
          ),
      })
      .from(routes)
      .where(eq(routes.projectId, draft.id)),
    getLabelOptions(draft.packs),
    db
      .select({
        connection: destinationConnections,
        usable: sql<boolean>`${oauthApplications.enabled} and ${oauthApplications.credentialErrorRevision} is distinct from ${oauthApplications.revision}`,
        unresolved: sql<boolean>`${destinationConnections.refreshState} = 'uncertain' or (${destinationConnections.refreshState} = 'running' and ${destinationConnections.admissionClosedAt} is not null) or exists (select 1 from ${destinationRequests} where ${destinationRequests.connectionId} = ${destinationConnections.id} and (${destinationRequests.state} = 'uncertain' or (${destinationRequests.state} = 'running' and ${destinationRequests.deadlineAt} <= clock_timestamp())))`,
      })
      .from(destinationConnections)
      .innerJoin(
        oauthApplications,
        eq(oauthApplications.id, destinationConnections.applicationId),
      )
      .where(eq(destinationConnections.projectId, draft.id)),
    readOAuthApplications(db, process.env),
    readProviderCleanup(db, process.env, draft.id, cleanupBefore),
  ]);
  const views = new Map(
    connections.map(
      ({ connection, usable, unresolved }): [string, ConnectionView] => {
        const details =
          key === undefined
            ? null
            : openConnectionDetails(connection, key, context.workspaceId);
        const health = connectionHealth({
          readable: details !== null,
          unresolved,
          closed: connection.admissionClosedAt !== null,
          reconnect: connection.state === 'needs-reconnect',
          usable,
        });
        return [
          connection.id,
          {
            provider: connection.provider,
            ...connectionLabels(details),
            health,
            closed: connection.admissionClosedAt !== null,
            configurationUrl:
              details?.provider === 'slack' ? details.configurationUrl : null,
          },
        ];
      },
    ),
  );
  const blocked = routesBlocked(scope.state, key !== undefined);
  return {
    canSave: blocked === null,
    canRemove: blocked !== 'suspended',
    blocked,
    routeRepairs: await routeRepairs(scope),
    labels,
    routes: rows.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      label: row.match.label ?? null,
      minRelevance: row.match.minRelevance ?? null,
      source: row.match.source ?? null,
      briefs: row.briefs,
      connection:
        row.connectionId === null
          ? null
          : (views.get(row.connectionId) ?? null),
      activity: routeActivity(row.lastSentAt, row.checked, new Date()),
    })),
    connect: OAUTH_PROVIDERS.map((provider) => ({
      provider,
      availability: availability(
        apps.find((app) => app.provider === provider),
        provider,
        APP_URL,
      ),
    })),
    superAdmin:
      context.principal.kind === 'session' && context.principal.superAdmin,
    cleanup: cleanup.items,
    cleanupNext: cleanup.next,
  };
}
