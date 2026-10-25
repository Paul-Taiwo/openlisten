import type { OutboundScope } from '../types.ts';

export function sameScope(a: OutboundScope, b: OutboundScope): boolean {
  if (a.kind === 'admin' || b.kind === 'admin') return a.kind === b.kind;
  return a.workspaceId === b.workspaceId;
}
