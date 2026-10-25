import {
  NO_WORKSPACE_ROLE,
  ROLE_NAMES,
  SUPER_ADMIN_LABEL,
} from '../constants.ts';
import type { ShellIdentity } from '../types.ts';

export function roleLine(identity: ShellIdentity): string {
  const role =
    identity.workspace === null
      ? NO_WORKSPACE_ROLE
      : ROLE_NAMES[identity.workspace.role];
  return identity.superAdmin ? `${role} · ${SUPER_ADMIN_LABEL}` : role;
}
