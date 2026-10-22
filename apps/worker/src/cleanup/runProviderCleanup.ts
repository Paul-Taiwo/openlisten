import {
  OAUTH_REQUEST_TIMEOUT_MS,
  PROVIDER_CLEANUP_BATCH,
  PROVIDER_CLEANUP_INSPECTIONS,
  claimProviderCleanup,
  finishProviderCleanup,
  refusedBeforeDispatch,
  safeErrorDiagnostic,
  workspaceFetch,
  type CleanupFinish,
  type Db,
  type EnvSource,
  type Logger,
} from '@openlisten/core';
import {
  OutputRejectedError,
  ProviderUnavailableError,
  type deleteDiscordWebhook,
} from '@openlisten/outputs';

import { PROVIDER_CLEANUP_FAILED_LOG } from '../constants.ts';

export async function runProviderCleanup(deps: {
  db: Db;
  env: EnvSource;
  now: () => Date;
  logger: Logger;
  deleteWebhook: typeof deleteDiscordWebhook;
}): Promise<number> {
  const { db, env, now, logger } = deps;
  let finished = 0;
  let budget = PROVIDER_CLEANUP_INSPECTIONS;
  while (finished < PROVIDER_CLEANUP_BATCH && budget > 0) {
    const { claim, inspected } = await claimProviderCleanup(
      db,
      env,
      now(),
      budget,
    );
    budget -= inspected;
    if (claim === null) break;
    let outcome: CleanupFinish;
    try {
      await deps.deleteWebhook(claim.webhookId, claim.webhookToken, {
        fetch: workspaceFetch(db, claim.workspaceId, 'provider-oauth'),
        timeoutMs: OAUTH_REQUEST_TIMEOUT_MS,
        now,
      });
      outcome = { kind: 'succeeded' };
    } catch (error) {
      outcome =
        error instanceof ProviderUnavailableError ||
        refusedBeforeDispatch(error)
          ? { kind: 'retry' }
          : error instanceof OutputRejectedError
            ? { kind: 'manual', reason: 'provider-refused' }
            : { kind: 'uncertain' };
      logger.warn(
        {
          cleanupId: claim.id,
          outcome: outcome.kind,
          ...safeErrorDiagnostic(error),
        },
        PROVIDER_CLEANUP_FAILED_LOG,
      );
    }
    await finishProviderCleanup(db, {
      id: claim.id,
      executionToken: claim.executionToken,
      attempts: claim.attempts,
      outcome,
      now: now(),
    });
    finished += 1;
  }
  return finished;
}
