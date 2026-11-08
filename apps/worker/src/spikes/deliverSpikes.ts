import {
  schema,
  stoppableFetch,
  stoppedWork,
  workspaceFetch,
  lockRoute,
  currentRoute,
  markNeedsReconnect,
} from '@openlisten/core';
import { readRouteOutput, spikeAlertSchema } from '@openlisten/outputs';
import { and, eq, inArray } from 'drizzle-orm';

import { deliveryFailure } from '../alerts/deliveryFailure.ts';
import {
  DELIVERY_BUDGET_LOG,
  DELIVERY_STOPPED_LOG,
  STORED_ALERT_INVALID,
  WEBHOOK_GONE_LOG,
} from '../constants.ts';
import { countedFetch } from '../runtime/countedFetch.ts';
import type { RouteOutcome, SpikeDeps } from '../types.ts';
import { recordSpikeDelivery } from './recordSpikeDelivery.ts';
import { projectWorkspace } from '../projects/projectWorkspace.ts';

const { routes, spikeDeliveries, spikes } = schema;

export async function deliverSpikes(
  deps: SpikeDeps,
  projectId: string,
  now: Date,
): Promise<RouteOutcome> {
  const { db, config, logger } = deps;
  const outcome: RouteOutcome = { sent: 0, failed: 0, retry: null };
  const due = await db
    .select({ spike: spikes, route: routes })
    .from(spikeDeliveries)
    .innerJoin(spikes, eq(spikes.id, spikeDeliveries.spikeId))
    .innerJoin(routes, eq(routes.id, spikeDeliveries.routeId))
    .where(
      and(
        eq(spikes.projectId, projectId),
        inArray(spikeDeliveries.status, ['pending', 'retrying']),
      ),
    )
    .orderBy(spikeDeliveries.updatedAt);
  if (due.length === 0) return outcome;
  const key = config.ENCRYPTION_KEY;
  if (key === undefined) {
    logger.warn(
      { projectId },
      'ENCRYPTION_KEY is not set; spike alerts skipped',
    );
    return outcome;
  }

  const workspaceId = await projectWorkspace(db, projectId);
  if (workspaceId === null) return outcome;
  const started = deps.now().getTime();
  for (const { spike, route } of due) {
    if (deps.signal.aborted) break;
    if (deps.now().getTime() - started >= config.OUTPUT_JOB_BUDGET_MS) {
      logger.warn({ projectId, sent: outcome.sent }, DELIVERY_BUDGET_LOG);
      break;
    }
    const output = readRouteOutput(route, key, workspaceId, logger);
    if (output === null || output.kind === 'linear') continue;
    const alert = spikeAlertSchema.safeParse(spike.alert);
    await db.transaction(async (tx) => {
      await lockRoute(tx, route.id);
      const fresh = await currentRoute(tx, route);
      if (fresh.status !== 'current') return;
      const freshOutput = readRouteOutput(
        fresh.route,
        key,
        workspaceId,
        logger,
      );
      if (freshOutput === null || freshOutput.kind === 'linear') return;
      const [current] = await tx
        .select({ status: spikeDeliveries.status })
        .from(spikeDeliveries)
        .where(
          and(
            eq(spikeDeliveries.spikeId, spike.id),
            eq(spikeDeliveries.routeId, route.id),
          ),
        )
        .for('update');
      if (current === undefined) return;
      if (current.status === 'sent' || current.status === 'failed') return;
      const record = { spikeId: spike.id, routeId: route.id };
      if (!alert.success) {
        await recordSpikeDelivery(tx, {
          ...record,
          status: 'failed',
          lastError: STORED_ALERT_INVALID,
          updatedAt: now,
        });
        outcome.failed += 1;
        logger.error(
          { spikeId: spike.id, routeId: route.id },
          STORED_ALERT_INVALID,
        );
        return;
      }
      if (deps.signal.aborted) return;
      try {
        await deps.outputs.sendSpikeAlert(freshOutput, alert.data, {
          timeoutMs: config.OUTPUT_REQUEST_TIMEOUT_MS,
          fetch: stoppableFetch(
            countedFetch(
              workspaceFetch(tx, workspaceId, 'delivery'),
              deps.onRequest,
            ),
            deps.signal,
          ),
          now: deps.now,
        });
      } catch (error) {
        if (stoppedWork(error)) {
          logger.info(
            { spikeId: spike.id, routeId: route.id },
            DELIVERY_STOPPED_LOG,
          );
          return;
        }
        const { status, lastError, definitive, gone } = deliveryFailure(error);
        if (gone && fresh.route.connectionId !== null) {
          await markNeedsReconnect(tx, fresh.route.connectionId, now);
          logger.warn(
            { spikeId: spike.id, routeId: route.id },
            WEBHOOK_GONE_LOG,
          );
          return;
        }
        await recordSpikeDelivery(tx, {
          ...record,
          status,
          lastError,
          updatedAt: now,
        });
        if (definitive) outcome.failed += 1;
        else {
          outcome.retry ??= new Error('Spike alert delivery failed', {
            cause: error,
          });
        }
        logger.warn(
          { err: error, routeId: route.id, spikeId: spike.id, definitive },
          definitive
            ? 'Output rejected the spike alert'
            : 'Spike alert will retry',
        );
        return;
      }
      await recordSpikeDelivery(tx, {
        ...record,
        status: 'sent',
        lastError: null,
        updatedAt: now,
      });
      outcome.sent += 1;
    });
  }
  return outcome;
}
