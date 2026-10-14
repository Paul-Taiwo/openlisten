import { OutputRejectedError } from '@openlisten/outputs';

import type { RouteDelivery, RouteOutcome } from '../types.ts';
import { recordDelivery } from './recordDelivery.ts';

export async function deliverRoute(
  delivery: RouteDelivery,
): Promise<RouteOutcome> {
  const { deps, tx, route, output, project, now } = delivery;
  const options = { timeoutMs: deps.config.OUTPUT_REQUEST_TIMEOUT_MS };
  const outcome: RouteOutcome = { sent: 0, failed: 0, retry: null };
  if (delivery.mentions.length === 0) return outcome;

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
    const definitive = error instanceof OutputRejectedError;
    await recordDelivery(tx, {
      routeId: route.id,
      mentionIds,
      status: definitive ? 'failed' : 'retrying',
      lastError: error instanceof Error ? error.message : String(error),
      externalUrl: null,
      updatedAt: now(),
    });
    if (definitive) outcome.failed += mentionIds.length;
    else outcome.retry ??= new Error('Alert delivery failed', { cause: error });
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
    for (const mention of delivery.mentions) {
      let issueUrl: string;
      try {
        ({ issueUrl } = await deps.outputs.createLinearIssue(
          output,
          { project, mention },
          options,
        ));
      } catch (error) {
        await fail([mention.id], error);
        continue;
      }
      await succeed([mention.id], issueUrl);
    }
    return outcome;
  }

  const ids = delivery.mentions.map((mention) => mention.id);
  try {
    await deps.outputs.sendDigest(
      output,
      { project, mentions: delivery.mentions },
      options,
    );
  } catch (error) {
    await fail(ids, error);
    return outcome;
  }
  await succeed(ids, null);
  return outcome;
}
