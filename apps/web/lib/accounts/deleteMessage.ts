import { DELETE_COPY, PASSWORD_CONFIRM_COPY } from '../constants.ts';
import type { DeleteAccountOutcome, DeleteWorkspaceOutcome } from '../types.ts';

export function deleteMessage({
  status,
  workspace,
  project = false,
}: {
  status: DeleteWorkspaceOutcome['status'] | DeleteAccountOutcome['status'];
  workspace?: string;
  project?: boolean;
}): string | null {
  switch (status) {
    case 'ok':
      return null;
    case 'password':
      return PASSWORD_CONFIRM_COPY.wrong;
    case 'name':
      return project ? DELETE_COPY.projectName : DELETE_COPY.name;
    case 'busy':
      return DELETE_COPY.busy;
    case 'last-super-admin':
      return DELETE_COPY.lastSuperAdmin;
    case 'last-owner':
      return DELETE_COPY.lastOwner(workspace ?? '');
    case 'destinations':
    case 'connecting':
    case 'cleanup':
    case 'linear':
      return workspace === undefined
        ? DELETE_COPY.blockers[status]
        : DELETE_COPY.inWorkspace(workspace, DELETE_COPY.blockers[status]);
    default:
      return DELETE_COPY.failed;
  }
}
