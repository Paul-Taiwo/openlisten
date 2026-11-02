import {
  loadNetworkPolicy,
  lockRoute,
  currentRoute,
  markNeedsReconnect,
  schema,
  stoppableFetch,
  stoppedWork,
  workspaceFetch,
  type OutboundScope,
} from '@openlisten/core';
import { readRouteOutput, type Brief } from '@openlisten/outputs';
import { and, eq, inArray } from 'drizzle-orm';

import { deliveryFailure } from '../alerts/deliveryFailure.ts';
import {
  BRIEF_DESTINATION_PAUSED,
  BRIEF_DESTINATION_PAUSED_LOG,
  WEBHOOK_GONE_LOG,
  DELIVERY_STOPPED_LOG,
  EMAIL_DESTINATION,
} from '../constants.ts';
import type { BriefDeps, BriefSend, RouteOutcome } from '../types.ts';
import { countedFetch } from '../runtime/countedFetch.ts';
import { appended } from './appended.ts';
import { briefRouteCondition } from './briefRouteCondition.ts';
import { smtpConfig } from './smtpConfig.ts';
import { projectWorkspace } from '../projects/projectWorkspace.ts';

const { briefs, routes } = schema;

export async function deliverBrief(
  deps: BriefDeps,
  briefId: string,
  brief: Brief,
  destinations: string[],
): Promise<RouteOutcome> {
  const { db, config, logger } = deps;
  const outcome: RouteOutcome = { sent: 0, failed: 0, retry: null };
  const options = {
    timeoutMs: config.OUTPUT_REQUEST_TIMEOUT_MS,
    now: deps.now,
  };
  const smtp = smtpConfig(config);
  const key = config.ENCRYPTION_KEY;
  const routeIds = destinations.filter(
    (destination) => destination !== EMAIL_DESTINATION,
  );
  const reachable = new Map(
    routeIds.length === 0
      ? []
      : (
          await db
            .select()
            .from(routes)
            .where(
              and(
                briefRouteCondition(brief.project.id),
                inArray(routes.id, routeIds),
              ),
            )
        ).map((route) => [route.id, route]),
  );
  const workspaceId = await projectWorkspace(db, brief.project.id);
  const sends: BriefSend[] = destinations.map((destination) => {
    if (destination === EMAIL_DESTINATION) {
      return {
        destination,
        send:
          smtp === null || workspaceId === null
            ? null
            : (tx) => {
                const scope: OutboundScope = { kind: 'workspace', workspaceId };
                return deps.outputs.sendBriefEmail(smtp, brief, {
                  ...options,
                  network: {
                    scope,
                    loadPolicy: () => loadNetworkPolicy(tx, scope),
                  },
                });
              },
      };
    }
    return { destination, send: null };
  });

  for (const { destination, send: planned } of sends) {
    if (deps.signal.aborted) break;
    await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ sentTo: briefs.sentTo, rejectedTo: briefs.rejectedTo })
        .from(briefs)
        .where(eq(briefs.id, briefId))
        .for('update');
      if (row === undefined) throw new Error(`Brief ${briefId} is missing`);
      if (
        row.sentTo.includes(destination) ||
        row.rejectedTo.includes(destination)
      ) {
        return;
      }
      const reject = async () => {
        await tx
          .update(briefs)
          .set({ rejectedTo: appended(briefs.rejectedTo, destination) })
          .where(eq(briefs.id, briefId));
        outcome.failed += 1;
      };
      let send = planned;
      let connectionId: string | null = null;
      const snapshot = reachable.get(destination);
      if (
        destination !== EMAIL_DESTINATION &&
        snapshot !== undefined &&
        key !== undefined &&
        workspaceId !== null
      ) {
        await lockRoute(tx, snapshot.id);
        const fresh = await currentRoute(tx, snapshot);
        if (fresh.status === 'paused') {
          outcome.retry ??= new Error(BRIEF_DESTINATION_PAUSED);
          logger.info({ briefId, destination }, BRIEF_DESTINATION_PAUSED_LOG);
          return;
        }
        if (fresh.status === 'current') ({ connectionId } = fresh.route);
        const output =
          fresh.status === 'current'
            ? readRouteOutput(fresh.route, key, workspaceId, logger)
            : null;
        send =
          output === null || output.kind === 'linear'
            ? null
            : (sending) =>
                deps.outputs.sendBrief(output, brief, {
                  ...options,
                  fetch: stoppableFetch(
                    countedFetch(
                      workspaceFetch(sending, workspaceId, 'delivery'),
                      deps.onRequest,
                    ),
                    deps.signal,
                  ),
                });
      }
      if (send === null) {
        await reject();
        logger.warn(
          { briefId, destination },
          'Destination can no longer receive briefs; not retried',
        );
        return;
      }
      if (deps.signal.aborted) return;
      if (destination === EMAIL_DESTINATION) deps.onRequest();
      try {
        await send(tx);
      } catch (error) {
        if (stoppedWork(error)) {
          logger.info({ briefId, destination }, DELIVERY_STOPPED_LOG);
          return;
        }
        const { definitive, gone } = deliveryFailure(error);
        if (gone && connectionId !== null) {
          await markNeedsReconnect(tx, connectionId, deps.now());
          outcome.retry ??= new Error(BRIEF_DESTINATION_PAUSED);
          logger.warn({ briefId, destination }, WEBHOOK_GONE_LOG);
          return;
        }
        if (definitive) await reject();
        else {
          outcome.retry ??= new Error('Brief delivery failed', {
            cause: error,
          });
        }
        logger.warn(
          { err: error, briefId, destination, definitive },
          definitive
            ? 'Output rejected the brief'
            : 'Brief delivery will retry',
        );
        return;
      }
      await tx
        .update(briefs)
        .set({ sentTo: appended(briefs.sentTo, destination) })
        .where(eq(briefs.id, briefId));
      outcome.sent += 1;
    });
  }
  return outcome;
}
