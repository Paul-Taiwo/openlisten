import {
  WorkStoppedError,
  markNeedsReconnect,
  stoppableFetch,
  workspaceFetch,
  policyRefusal,
} from '@openlisten/core';

import type { RouteDelivery, AlertRouteOutcome } from '../types.ts';
import { manualLinearAccess } from '@openlisten/outputs';

import { WEBHOOK_GONE_LOG } from '../constants.ts';
import { ProviderOutcomeError } from '../execution/providerOutcomeError.ts';
import { deliveryFailure } from './deliveryFailure.ts';
import { recordDelivery } from './recordDelivery.ts';

export async function deliverRoute(
  delivery: RouteDelivery,
): Promise<AlertRouteOutcome> {
  const { deps, tx, route, output, project, now, workspaceId } = delivery;
  const options = { timeoutMs: deps.config.OUTPUT_REQUEST_TIMEOUT_MS, now };
  const outcome: AlertRouteOutcome = {
    sent: 0,
    failed: 0,
    stopped: false,
    retry: null,
    paused: false,
  };
  if (delivery.mentions.length === 0) return outcome;
  const { signal } = deps;

  const succeed = async (mentionIds: string[], externalUrl: string | null) => {
    await recordDelivery(tx, {
      routeId: route.id,
      mentionIds,
      status: 'sent',
      lastError: null,
      externalUrl,
      updatedAt: now(),
    });
    outcome.sent += mentionIds.length;
  };
  const fail = async (mentionIds: string[], error: unknown) => {
    const { status, lastError, definitive, gone } = deliveryFailure(error);
    if (gone && route.connectionId !== null) {
      await markNeedsReconnect(tx, route.connectionId, now());
      outcome.paused = true;
      deps.logger.warn(
        { routeId: route.id, mentions: mentionIds.length },
        WEBHOOK_GONE_LOG,
      );
      return;
    }
    await recordDelivery(tx, {
      routeId: route.id,
      mentionIds,
      status,
      lastError,
      externalUrl: null,
      updatedAt: now(),
    });
    if (definitive) outcome.failed += mentionIds.length;
    else {
      const attributable = !policyRefusal(error);
      if (
        outcome.retry === null ||
        (attributable && !outcome.retry.attributable)
      )
        outcome.retry = new ProviderOutcomeError('Alert delivery failed', {
          cause: error,
          attributable,
        });
    }
    deps.logger.warn(
      {
        err: error,
        routeId: route.id,
        mentions: mentionIds.length,
        definitive,
      },
      definitive ? 'Output rejected the alert' : 'Alert delivery will retry',
    );
  };

  if (output.kind === 'linear') {
    const access = manualLinearAccess(output);
    if (access === null) {
      outcome.paused = true;
      return outcome;
    }
    for (const mention of delivery.mentions) {
      if (signal.aborted) {
        outcome.stopped = true;
        break;
      }
      let issueUrl: string;
      try {
        ({ issueUrl } = await deps.outputs.createLinearIssue(
          access,
          { project, mention },
          {
            ...options,
            fetch: stoppableFetch(
              workspaceFetch(tx, workspaceId, 'credentialed'),
              signal,
            ),
          },
        ));
      } catch (error) {
        if (error instanceof WorkStoppedError) {
          outcome.stopped = true;
          break;
        }
        await fail([mention.id], error);
        continue;
      }
      await succeed([mention.id], issueUrl);
    }
    return outcome;
  }

  const ids = delivery.mentions.map((mention) => mention.id);
  if (signal.aborted) {
    outcome.stopped = true;
    return outcome;
  }
  try {
    await deps.outputs.sendDigest(
      output,
      { project, mentions: delivery.mentions },
      {
        ...options,
        fetch: stoppableFetch(
          workspaceFetch(tx, workspaceId, 'delivery'),
          signal,
        ),
      },
    );
  } catch (error) {
    if (error instanceof WorkStoppedError) {
      outcome.stopped = true;
      return outcome;
    }
    await fail(ids, error);
    return outcome;
  }
  await succeed(ids, null);
  return outcome;
}
