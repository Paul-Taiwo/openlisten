import {
  connectedLinearBinding,
  DESTINATION_CONNECTION_LOCK_PREFIX,
  LINEAR_GRANT_REJECTED_STATUS,
  policyRefusal,
  resolveLinearAccess,
  schema,
  stoppableFetch,
  WorkStoppedError,
  workspaceFetch,
} from '@openlisten/core';
import {
  createLinearIssue,
  LinearUncertainError,
  LinearWithdrawnError,
  OutputRejectedError,
  type ConnectedLinearTransport,
} from '@openlisten/outputs';
import { and, eq, sql } from 'drizzle-orm';

import { claimFence } from '../execution/claimFence.ts';
import { ProviderOutcomeError } from '../execution/providerOutcomeError.ts';
import type {
  AlertRouteOutcome,
  ConnectedLinearDelivery,
  DeliveryRecord,
  Transaction,
} from '../types.ts';
import { deliveryFailure } from './deliveryFailure.ts';
import { recordDelivery } from './recordDelivery.ts';

const { routes } = schema;

export async function deliverConnectedLinear(
  delivery: ConnectedLinearDelivery,
): Promise<AlertRouteOutcome> {
  const { deps, claim, route, project, workspaceId, key, now } = delivery;
  const { db, signal } = deps;
  const outcome: AlertRouteOutcome = {
    sent: 0,
    failed: 0,
    stopped: false,
    retry: null,
    paused: false,
  };
  if (delivery.mentions.length === 0) return outcome;
  const owned = async (tx: Transaction) => {
    const [held] = await tx.execute<{ owned: boolean }>(
      sql`select ${claimFence(claim)} as owned`,
    );
    return held?.owned === true && !signal.aborted;
  };
  const options = {
    timeoutMs: deps.config.OUTPUT_REQUEST_TIMEOUT_MS,
    now,
    fetch: stoppableFetch(
      workspaceFetch(db, workspaceId, 'provider-oauth'),
      signal,
    ),
  };
  const ready = await resolveLinearAccess(
    db,
    key,
    {
      routeId: route.id,
      projectId: route.projectId,
      workspaceId,
      now,
      authorize: owned,
    },
    (grant) => deps.outputs.refreshLinearGrant(grant, options),
  );
  const binding =
    ready.status === 'ready' ? connectedLinearBinding(ready.binding) : null;
  if (
    ready.status !== 'ready' ||
    binding === null ||
    ready.expiresAt === null
  ) {
    outcome.paused = true;
    return outcome;
  }
  const account =
    (record: DeliveryRecord) =>
    async (tx: Transaction): Promise<'recorded' | 'fenced'> => {
      if (!(await owned(tx))) return 'fenced';
      const [bound] = await tx
        .select({ id: routes.id })
        .from(routes)
        .where(
          and(
            eq(routes.id, route.id),
            eq(routes.projectId, route.projectId),
            eq(routes.connectionId, binding.connectionId),
          ),
        );
      if (bound === undefined) return 'fenced';
      await recordDelivery(tx, record);
      return 'recorded';
    };
  const settleFailure = async (
    transport: ConnectedLinearTransport,
    record: DeliveryRecord,
  ) => {
    const finished = await transport.settle(account(record));
    if (finished !== 'idle') return finished;
    const fallback = await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${DESTINATION_CONNECTION_LOCK_PREFIX + binding.connectionId}, 0))`,
      );
      return account(record)(tx);
    });
    return fallback === 'recorded' ? 'finished' : 'fenced';
  };
  for (const mention of delivery.mentions) {
    if (signal.aborted) {
      outcome.stopped = true;
      break;
    }
    const transport = deps.outputs.connectedLinearTransport(
      db,
      key,
      {
        binding,
        authorization: ready.authorization,
        expiresAt: ready.expiresAt,
        authorize: owned,
      },
      options,
    );
    const record = (
      fields: Pick<DeliveryRecord, 'status' | 'lastError' | 'externalUrl'>,
    ): DeliveryRecord => ({
      routeId: route.id,
      mentionIds: [mention.id],
      ...fields,
      updatedAt: now(),
    });
    try {
      let result;
      let failure: unknown = null;
      try {
        result = await createLinearIssue(transport, { project, mention });
      } catch (error) {
        if (
          error instanceof LinearWithdrawnError ||
          error instanceof LinearUncertainError ||
          error instanceof WorkStoppedError
        )
          throw error;
        failure = error;
      }
      if (result !== undefined) {
        const finished = await transport.settle(
          account(
            record({
              status: 'sent',
              lastError: null,
              externalUrl: result.issueUrl,
            }),
          ),
        );
        if (finished !== 'finished') {
          outcome.stopped = true;
          break;
        }
        outcome.sent += 1;
        continue;
      }
      if (
        failure instanceof OutputRejectedError &&
        failure.status === LINEAR_GRANT_REJECTED_STATUS
      ) {
        const finished = await transport.settle(null);
        if (finished === 'reconnect' || finished === 'idle')
          outcome.paused = true;
        else outcome.stopped = true;
        break;
      }
      const { status, lastError, definitive } = deliveryFailure(failure);
      const finished = await settleFailure(
        transport,
        record({ status, lastError, externalUrl: null }),
      );
      if (finished !== 'finished') {
        outcome.stopped = true;
        break;
      }
      if (definitive) outcome.failed += 1;
      else {
        const attributable = !policyRefusal(failure);
        if (
          outcome.retry === null ||
          (attributable && !outcome.retry.attributable)
        )
          outcome.retry = new ProviderOutcomeError('Alert delivery failed', {
            cause: failure,
            attributable,
          });
      }
    } catch (error) {
      if (error instanceof WorkStoppedError) {
        outcome.stopped = true;
        break;
      }
      if (
        error instanceof LinearWithdrawnError ||
        error instanceof LinearUncertainError
      ) {
        outcome.paused = true;
        break;
      }
      throw error;
    }
  }
  return outcome;
}
