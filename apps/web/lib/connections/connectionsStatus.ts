import type { SettingsHealth, WorkspaceState } from '@openlisten/core';

import type { ConnectionsData } from '../types.ts';

export function connectionsStatus(
  state: WorkspaceState,
  health: SettingsHealth['status'],
): ConnectionsData['status'] {
  switch (state) {
    case 'ready':
      return health === 'damaged' ? 'unreadable' : health;
    case 'locked':
      return 'locked';
    case 'settings-unreadable':
      return 'unreadable';
    case 'routes-unreadable':
      return 'routes-unreadable';
    case 'suspended':
    case 'missing':
      return 'suspended';
  }
}
