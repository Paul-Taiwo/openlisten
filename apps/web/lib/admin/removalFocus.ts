import { NETWORK_APPROVE_ID, NETWORK_REMOVE_PREFIX } from '../constants.ts';
import type { NetworkExceptionRow } from '../types.ts';

export function removalFocus(
  exceptions: NetworkExceptionRow[],
  removedId: string,
): string {
  const index = exceptions.findIndex(({ id }) => id === removedId);
  const neighbour = exceptions[index + 1] ?? exceptions[index - 1];
  return neighbour === undefined || neighbour.id === removedId
    ? NETWORK_APPROVE_ID
    : `${NETWORK_REMOVE_PREFIX}${neighbour.id}`;
}
