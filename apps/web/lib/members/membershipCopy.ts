import { INVITE_REPLACEMENT } from '../constants.ts';
import type { MembershipTarget } from '../types.ts';

export function membershipCopy(
  target: MembershipTarget | null,
  workspaceName: string,
  invitationDays: number,
) {
  if (target === null) return { title: '', description: '' };
  switch (target.kind) {
    case 'invite':
      return {
        title: `Invite to ${workspaceName}`,
        description: `The link works once and expires in ${String(invitationDays)} days. ${INVITE_REPLACEMENT}`,
      };
    case 'leave':
      return {
        title: `Leave ${workspaceName}?`,
        description:
          'You’ll lose access to this workspace. An owner will need to invite you to return.',
      };
    case 'revoke':
      return {
        title: 'Revoke invitation?',
        description: 'The link will stop working.',
      };
    case 'transfer':
      return {
        title: 'Transfer ownership',
        description: `${target.email} becomes an owner of ${workspaceName}. You become an admin and lose access to member management.`,
      };
    case 'role':
      return {
        title: `Change ${target.email}’s role`,
        description:
          'Members can read and triage. Admins can change settings and spending.',
      };
    case 'remove':
      return {
        title: `Remove ${target.email}?`,
        description: `${target.email} loses access to ${workspaceName}.`,
      };
  }
}
