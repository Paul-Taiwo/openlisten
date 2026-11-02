import {
  admitLinearRequest,
  finishLinearRequest,
  LINEAR_PAYLOAD_VERSION,
  linearReceiptSchema,
  refusedBeforeDispatch,
  type Db,
  type DbTransaction,
  type LinearPermit,
  type LinearReceipt,
  type LinearRequestOperation,
} from '@openlisten/core';

import { OutputRejectedError } from '../http/outputRejectedError.ts';
import type {
  ConnectedLinearAccess,
  ConnectedLinearTransport,
  OutputOptions,
} from '../types.ts';
import { linearRequest } from './linearRequest.ts';
import { LinearUncertainError } from './linearUncertainError.ts';
import { LinearWithdrawnError } from './linearWithdrawnError.ts';

export function connectedLinearTransport(
  db: Db,
  key: string,
  access: ConnectedLinearAccess,
  options: OutputOptions,
): ConnectedLinearTransport {
  let held: { permit: LinearPermit; receipt: LinearReceipt } | null = null;
  const finish = async (
    permit: LinearPermit,
    receipt: LinearReceipt,
    record: ((tx: DbTransaction) => Promise<'recorded' | 'fenced'>) | null,
  ) => {
    const finished = await finishLinearRequest(db, permit, receipt, record);
    if (finished === 'lost') throw new LinearWithdrawnError('lost');
    return finished;
  };
  const failed = (
    operation: LinearRequestOperation,
    error: unknown,
  ): LinearReceipt => {
    const status = error instanceof OutputRejectedError ? error.status : null;
    if (refusedBeforeDispatch(error))
      return { version: LINEAR_PAYLOAD_VERSION, operation, outcome: 'unsent' };
    if (operation === 'issue-create' || operation === 'attachment-create')
      return error instanceof OutputRejectedError && !error.unproven
        ? {
            version: LINEAR_PAYLOAD_VERSION,
            operation,
            outcome: 'rejected',
            status: error.status,
          }
        : { version: LINEAR_PAYLOAD_VERSION, operation, outcome: 'unknown' };
    return {
      version: LINEAR_PAYLOAD_VERSION,
      operation,
      outcome: 'read-failed',
      status,
    };
  };
  return {
    teamId: access.binding.teamId,
    async send(operation, issueId, query, variables, schema, receipt) {
      if (held !== null) {
        const previous = held;
        held = null;
        await finish(previous.permit, previous.receipt, null);
      }
      const admission = await admitLinearRequest(db, key, {
        ...access,
        operation,
        issueId,
        timeoutMs: options.timeoutMs,
      });
      if (admission.status === 'withdrawn')
        throw new LinearWithdrawnError(admission.reason);
      const { permit } = admission;
      if (options.now() > permit.dispatchBy) {
        await finish(
          permit,
          { version: LINEAR_PAYLOAD_VERSION, operation, outcome: 'unsent' },
          null,
        );
        throw new LinearWithdrawnError('dispatch-expired');
      }
      let value: Awaited<ReturnType<typeof schema.parse>>;
      try {
        value = await linearRequest(
          permit.authorization,
          query,
          variables,
          schema,
          options,
        );
      } catch (error) {
        const outcome = failed(operation, error);
        if (outcome.outcome === 'rejected') {
          held = { permit, receipt: outcome };
          throw error;
        }
        await finish(permit, outcome, null);
        if (outcome.outcome === 'unknown')
          throw new LinearUncertainError({ cause: error });
        throw error;
      }
      const evidence = linearReceiptSchema.safeParse(receipt(value));
      if (!evidence.success) {
        const unusable = new Error('Linear returned unusable evidence');
        const outcome = failed(operation, unusable);
        await finish(permit, outcome, null);
        if (outcome.outcome === 'unknown')
          throw new LinearUncertainError({ cause: unusable });
        throw unusable;
      }
      held = { permit, receipt: evidence.data };
      return value;
    },
    async settle(record) {
      if (held === null) return 'idle';
      const finished = await finish(held.permit, held.receipt, record);
      held = null;
      return finished;
    },
  };
}
