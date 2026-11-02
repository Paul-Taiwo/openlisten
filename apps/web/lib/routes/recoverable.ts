import type { WorkspaceState } from '@openlisten/core';

export function recoverable(state: WorkspaceState): boolean {
  return state !== 'suspended' && state !== 'missing';
}
