import { LINEAR_FINISH_ATTEMPTS } from '../constants.ts';
import type {
  Db,
  LinearAccessRequest,
  LinearAccessResult,
  LinearRefreshGrant,
  LinearRefreshOutcome,
} from '../types.ts';
import { claimLinearAccess } from './claimLinearAccess.ts';
import { commitLinearRefresh } from './commitLinearRefresh.ts';

export async function resolveLinearAccess(
  db: Db,
  key: string,
  request: LinearAccessRequest,
  refresh: (grant: LinearRefreshGrant) => Promise<LinearRefreshOutcome>,
): Promise<LinearAccessResult> {
  const step = await db.transaction((tx) =>
    claimLinearAccess(tx, key, request),
  );
  if (step.kind === 'done') return step.result;
  const started = request.now();
  const outcome = await refresh(step.claim.grant).catch(
    (): LinearRefreshOutcome => ({ kind: 'uncertain' }),
  );
  let failure: unknown;
  for (let attempt = 0; attempt < LINEAR_FINISH_ATTEMPTS; attempt += 1) {
    try {
      return await db.transaction((tx) =>
        commitLinearRefresh(tx, key, request, step.claim, outcome, started),
      );
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}
