import type { Capability, WorkspaceRole } from '../types.ts';

export function roleAllows(role: WorkspaceRole, capability: Capability) {
  if (role === 'member')
    return capability === 'read' || capability === 'triage';
  if (capability === 'manage-members' || capability === 'manage-ownership')
    return role === 'owner';
  return true;
}
