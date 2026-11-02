import { DEFAULT_WORKSPACE_ID, type WorkspaceContext } from '@openlisten/core';

export const ownerContext: WorkspaceContext = {
  principal: {
    kind: 'session',
    userId: '00000000-0000-4000-8000-0000000000f1',
    sessionId: '00000000-0000-4000-8000-0000000000f2',
    superAdmin: true,
  },
  workspaceId: DEFAULT_WORKSPACE_ID,
  role: 'owner',
};
