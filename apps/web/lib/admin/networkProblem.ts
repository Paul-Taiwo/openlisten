import { NETWORK_PROBLEMS } from '../constants.ts';
import type { NetworkOutcome } from '../types.ts';

export function networkProblem(
  outcome: NetworkOutcome | null,
  conflict: string,
): string | null {
  if (
    outcome === null ||
    outcome.status === 'ok' ||
    outcome.status === 'confirm' ||
    outcome.status === 'password'
  )
    return null;
  if (outcome.status === 'invalid')
    return outcome.keys.length > 0 ? null : NETWORK_PROBLEMS.invalid;
  if (outcome.status === 'conflict') return conflict;
  return NETWORK_PROBLEMS[outcome.status];
}
