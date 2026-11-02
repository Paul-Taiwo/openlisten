import type { WorkspaceState } from '@openlisten/core';

import type { RoutesBlocked } from '../types.ts';

export function routesBlocked(
  state: WorkspaceState,
  hasKey: boolean,
): RoutesBlocked | null {
  switch (state) {
    case 'ready':
      return hasKey ? null : 'no-key';
    case 'locked':
      return 'no-key';
    case 'settings-unreadable':
    case 'routes-unreadable':
      return state;
    case 'suspended':
    case 'missing':
      return 'suspended';
  }
}
