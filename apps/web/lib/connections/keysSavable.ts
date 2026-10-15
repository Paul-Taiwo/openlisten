import type { ConnectionsStatus } from '../types.ts';

export function keysSavable(status: ConnectionsStatus): boolean {
  return status === 'ok' || status === 'env-invalid';
}
