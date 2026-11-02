import type { MentionState } from '../types.ts';

export function mentionState(row: {
  handled: boolean;
  dismissed: boolean;
}): MentionState {
  if (row.dismissed) return 'dismissed';
  return row.handled ? 'handled' : 'open';
}
