import type { ConnectionsStatus } from '../types.ts';

export function keysSavable(
  status: ConnectionsStatus,
  repairable: boolean,
): boolean {
  return status === 'ok' || (status === 'unreadable' && repairable);
}
