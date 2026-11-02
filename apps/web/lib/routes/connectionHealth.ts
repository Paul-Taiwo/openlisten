import type { ConnectionHealthState, ConnectionView } from '../types.ts';

export function connectionHealth(
  state: ConnectionHealthState,
): ConnectionView['health'] {
  if (!state.readable) return 'unreadable';
  if (state.unresolved) return 'needs-resolution';
  if (state.closed) return 'disconnect-pending';
  if (state.reconnect) return 'needs-reconnect';
  return state.usable ? 'connected' : 'paused-app';
}
