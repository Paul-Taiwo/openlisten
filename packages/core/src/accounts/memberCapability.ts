import type { Capability, MemberChange } from '../types.ts';

export function memberCapability(kind: MemberChange['kind']): Capability {
  if (kind === 'leave') return 'read';
  if (kind === 'transfer') return 'manage-ownership';
  return 'manage-members';
}
